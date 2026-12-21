/* 最小 SMTP 客户端（零依赖）：明文 25/587 + STARTTLS(587 显式升级) + TLS(465 隐式) + AUTH PLAIN/LOGIN/匿名；
   密钥只存 meta.db，不入环境变量与日志。v0.3.0 §15.3-3 */
import net from 'node:net';
import tls from 'node:tls';

export interface SmtpConfig {
  host: string; port: number; secure?: boolean;
  /** 加密方式：缺省=明文；'starttls'=明文连接后显式升级（587）；'tls'=隐式 TLS（465） */
  encryption?: 'starttls' | 'tls';
  /** 认证方式：缺省/AUTH PLAIN；'login'=AUTH LOGIN；'none'=匿名（不带认证） */
  authMethod?: 'plain' | 'login' | 'none';
  username?: string; password?: string;
  from: string; to: string[]; subject: string; text: string;
  timeoutMs?: number;
}

interface Line { code: number; text: string }

function rejectCRLF(v: string, label: string): void {
  if (/[\r\n]/.test(v)) throw Object.assign(new Error(`${label} 含换行符（CRLF 注入拒绝）`), { code: 'smtp_injection' });
}

interface SocketLike { on: net.Socket['on']; once: net.Socket['once']; off: net.Socket['off']; write: (s: string) => boolean; destroy: () => void; setTimeout: (ms: number) => void }

function readReply(socket: SocketLike, buffer: { buf: string }, timeoutMs: number): Promise<Line[]> {
  return new Promise((resolve, reject) => {
    const lines: Line[] = [];
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      err ? reject(err) : resolve(lines);
    };
    const timer = setTimeout(() => finish(new Error(`SMTP 超时（${timeoutMs}ms）`)), timeoutMs);
    const onData = (chunk: Buffer | string) => {
      buffer.buf += chunk.toString('utf8');
      let idx: number;
      while ((idx = buffer.buf.indexOf('\r\n')) >= 0) {
        const raw = buffer.buf.slice(0, idx);
        buffer.buf = buffer.buf.slice(idx + 2);
        const code = Number(raw.slice(0, 3));
        if (!Number.isFinite(code)) { finish(new Error(`SMTP 响应格式异常：${raw.slice(0, 80)}`)); return; }
        lines.push({ code, text: raw.slice(4) });
        if (raw[3] !== '-') {
          socket.off('data', onData);
          finish();
          return;
        }
      }
    };
    socket.on('data', onData);
    socket.once('error', (e) => finish(new Error(`SMTP 连接错误：${String((e as Error).message ?? e)}`)));
    socket.once('close', () => finish(new Error('SMTP 连接被关闭')));
  });
}

function sendLine(socket: SocketLike, line: string): void { socket.write(line + '\r\n'); }

export async function smtpSend(cfg: SmtpConfig): Promise<{ ok: boolean; transcript: string[]; error?: { code: string; message: string } }> {
  const timeoutMs = Math.min(60000, Math.max(3000, cfg.timeoutMs ?? 15000));
  const transcript: string[] = [];
  const buffer = { buf: '' };
  // 隐式 TLS（§15.3-3「TLS(465)」）：直接以 TLS 握手建连；servername 禁止 IP（Node 限制），IP 直连时不传
  let socket: SocketLike;
  const hostIsIp = net.isIP(cfg.host) !== 0;
  if (cfg.encryption === 'tls') {
    const opts = {
      host: cfg.host, port: cfg.port, rejectUnauthorized: false,
      ...(hostIsIp ? {} : { servername: cfg.host }),
    } as tls.ConnectionOptions;
    socket = tls.connect(opts);
  } else {
    socket = net.createConnection({ host: cfg.host, port: cfg.port });
  }
  socket.setTimeout(timeoutMs);
  try {
    // R3/N2b：CRLF 双层防护纳入 try——校验失败按 { ok:false } 返回（code=smtp_injection），不抛穿调用方
    rejectCRLF(cfg.from, 'from'); rejectCRLF(cfg.to.join(','), 'to');
    if (cfg.username) rejectCRLF(cfg.username, 'username');

    let reply = await readReply(socket, buffer, timeoutMs);
    if (reply[0]?.code !== 220) throw Object.assign(new Error(`SMTP 握手失败：${reply[0]?.code ?? '?'} ${reply[0]?.text ?? ''}`), { code: 'smtp_greeting' });
    transcript.push(`S: 220 ${reply[0].text}`);

    const step = async (line: string, expect: number[], label: string, redact = false): Promise<void> => {
      sendLine(socket, line);
      transcript.push(`${redact ? 'C: <已隐去凭据>' : `C: ${line.length > 120 ? line.slice(0, 120) + '…' : line}`}`);
      reply = await readReply(socket, buffer, timeoutMs);
      const code = reply[reply.length - 1]?.code ?? 0;
      transcript.push(`S: ${code}`);
      if (!expect.includes(code)) {
        throw Object.assign(new Error(`SMTP ${label} 失败：${code} ${reply[reply.length - 1]?.text ?? ''}`), { code: 'smtp_' + label });
      }
    };

    await step(`EHLO dsh-ai-connector`, [250], 'EHLO');
    // STARTTLS（§15.3-3）：明文连接后显式升级——清空残余缓冲后以 TLSSocket 包裹原 socket，再 EHLO
    if (cfg.encryption === 'starttls') {
      await step('STARTTLS', [220], 'STARTTLS');
      const raw = socket as unknown as net.Socket;
      raw.removeAllListeners('data');
      raw.removeAllListeners('error');
      raw.removeAllListeners('close');
      buffer.buf = '';
      socket = new tls.TLSSocket(raw, { isServer: false, rejectUnauthorized: false, ...(hostIsIp ? {} : { servername: cfg.host }) } as tls.TLSSocketOptions & { servername?: string }) as unknown as SocketLike;
      await step(`EHLO dsh-ai-connector`, [250], 'EHLO');
    }
    // 认证（§15.3-3）：AUTH PLAIN（默认）/ AUTH LOGIN / 匿名（跳过）
    const authMethod = cfg.authMethod === 'login' ? 'login' : cfg.authMethod === 'none' ? 'none' : 'plain';
    if (authMethod !== 'none' && cfg.username && cfg.password) {
      if (authMethod === 'plain') {
        const plain = Buffer.from(`\0${cfg.username}\0${cfg.password}`).toString('base64');
        await step(`AUTH PLAIN ${plain}`, [235], 'AUTH', true);
      } else {
        await step('AUTH LOGIN', [334], 'AUTH', true);
        await step(Buffer.from(cfg.username).toString('base64'), [334], 'AUTH', true);
        await step(Buffer.from(cfg.password).toString('base64'), [235], 'AUTH', true);
      }
    }
    await step(`MAIL FROM:<${cfg.from}>`, [250], 'MAIL');
    for (const rcpt of cfg.to) await step(`RCPT TO:<${rcpt}>`, [250, 251], 'RCPT');
    await step('DATA', [354], 'DATA');
    const headers = [
      `From: ${cfg.from}`,
      `To: ${cfg.to.join(', ')}`,
      `Subject: =?utf-8?B?${Buffer.from(cfg.subject).toString('base64')}?=`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
    ];
    const body = Buffer.from(cfg.text, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
    socket.write(headers.join('\r\n') + '\r\n\r\n' + body + '\r\n.\r\n');
    transcript.push('C: <DATA 内容（UTF-8 base64）>');
    reply = await readReply(socket, buffer, timeoutMs);
    if (reply[0]?.code !== 250) throw Object.assign(new Error(`SMTP DATA 失败：${reply[0]?.code} ${reply[0]?.text}`), { code: 'smtp_data' });
    transcript.push(`S: 250`);
    sendLine(socket, 'QUIT');
    transcript.push('C: QUIT');
    return { ok: true, transcript };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { ok: false, transcript, error: { code: err.code ?? 'smtp_failed', message: String(err.message ?? e) } };
  } finally {
    socket.destroy();
  }
}
