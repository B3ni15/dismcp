/**
 * TikTok web direct messages over the IM HTTP API (protobuf commands).
 * Ported from rice2411/tca-js (MIT), reduced to the HTTP operations the MCP server needs.
 */
import { cookieHeader, TIKTOK_IM_ORIGIN, TIKTOK_ORIGIN, TIKTOK_UA, type TiktokSession } from "./session";
import { ticketGuardHeaders } from "./security";

const AID_WEB = "1988";
const SDK_VERSION = "1.8.5";
const BUILD_NUMBER = "feffaa1:master";
const Cmd = {
  SendMessage: 100,
  GetMessagesByUserInit: 203,
  GetMessagesByConversation: 301,
  SetMessageProperty: 705,
  MarkRead: 2002,
} as const;
const MARK_READ_BODY_FIELD = 604;
const MessageType = { System: 1, Text: 7, ShareVideo: 8, PrivateImage: 1802, Sticker: 1805, Command: 50001 } as const;
const ConversationType = { OneToOne: 1 } as const;
const Resp = { cmd: 1, seq: 2, status: 3, error: 4, body: 6 } as const;
const MsgF = {
  conversationId: 1,
  conversationType: 2,
  serverMessageId: 3,
  indexInConversation: 4,
  conversationShortId: 5,
  type: 6,
  sender: 7,
  content: 8,
  ext: 9,
  createTime: 10,
  propertyList: 15,
  attachments: 20,
} as const;
const PropertyOp = { Add: 0, Remove: 1 } as const;
const REACTION_PREFIX = "e:";
const REACTION_LOVE_KEY = "e:love";
const REACTION_HEART = "❤️";

interface Field {
  n: number;
  wire: number;
  int: bigint;
  bytes: Buffer;
}

function readVarint(b: Buffer, i: number): [bigint, number] {
  let x = 0n;
  let shift = 0n;
  let c: number;
  do {
    if (i >= b.length) throw new Error("varint runs past end of buffer");
    c = b[i++]!;
    x |= BigInt(c & 127) << shift;
    shift += 7n;
  } while (c & 128);
  return [x, i];
}

function decodeFields(b: Buffer): Field[] | null {
  const out: Field[] = [];
  let i = 0;
  try {
    while (i < b.length) {
      const [key, j] = readVarint(b, i);
      i = j;
      const wire = Number(key & 7n);
      const n = Number(key >> 3n);
      if (n === 0) return null;
      if (wire === 0) {
        const [v, k] = readVarint(b, i);
        out.push({ n, wire, int: v, bytes: Buffer.alloc(0) });
        i = k;
      } else if (wire === 2) {
        const [len, k] = readVarint(b, i);
        const end = k + Number(len);
        if (end > b.length) return null;
        out.push({ n, wire, int: 0n, bytes: b.subarray(k, end) });
        i = end;
      } else if (wire === 1 || wire === 5) {
        const size = wire === 1 ? 8 : 4;
        if (i + size > b.length) return null;
        out.push({ n, wire, int: 0n, bytes: b.subarray(i, i + size) });
        i += size;
      } else {
        return null;
      }
    }
  } catch {
    return null;
  }
  return out;
}

class Msg {
  constructor(public readonly fields: Field[]) {}
  static parse(b: Buffer): Msg {
    const f = decodeFields(b);
    if (!f) throw new Error("Failed to decode protobuf");
    return new Msg(f);
  }
  static tryParse(b: Buffer | undefined): Msg | null {
    if (!b) return null;
    const f = decodeFields(b);
    return f ? new Msg(f) : null;
  }
  has(n: number): boolean {
    return this.fields.some((f) => f.n === n);
  }
  int(n: number): bigint {
    return this.fields.find((f) => f.n === n)?.int ?? 0n;
  }
  num(n: number): number {
    return Number(this.int(n));
  }
  id(n: number): string {
    return this.int(n).toString();
  }
  bytes(n: number): Buffer {
    return this.fields.find((f) => f.n === n)?.bytes ?? Buffer.alloc(0);
  }
  str(n: number): string {
    return this.bytes(n).toString("utf8");
  }
  strs(n: number): string[] {
    return this.fields.filter((f) => f.n === n).map((f) => f.bytes.toString("utf8"));
  }
  msg(n: number): Msg | null {
    return Msg.tryParse(this.fields.find((f) => f.n === n)?.bytes);
  }
  msgs(n: number): Msg[] {
    return this.fields
      .filter((f) => f.n === n)
      .map((f) => Msg.tryParse(f.bytes))
      .filter((m): m is Msg => m !== null);
  }
  map(n: number): Record<string, string> {
    const out: Record<string, string> = {};
    for (const m of this.msgs(n)) out[m.str(1)] = m.str(2);
    return out;
  }
}

function varint(x: bigint | number): Buffer {
  let v = typeof x === "bigint" ? x : BigInt(x);
  if (v < 0n) v = BigInt.asUintN(64, v);
  const out: number[] = [];
  do {
    const c = Number(v & 127n);
    v >>= 7n;
    out.push(v ? c | 128 : c);
  } while (v);
  return Buffer.from(out);
}

const key = (n: number, wire: number) => varint((BigInt(n) << 3n) | BigInt(wire));

class Writer {
  private parts: Buffer[] = [];
  int(n: number, v: bigint | number | string): this {
    this.parts.push(key(n, 0), varint(typeof v === "string" ? BigInt(v) : v));
    return this;
  }
  bytes(n: number, v: string | Buffer): this {
    const b = typeof v === "string" ? Buffer.from(v, "utf8") : v;
    this.parts.push(key(n, 2), varint(b.length), b);
    return this;
  }
  msg(n: number, w: Writer): this {
    return this.bytes(n, w.finish());
  }
  map(n: number, obj: Record<string, string>): this {
    for (const [k, v] of Object.entries(obj)) this.msg(n, new Writer().bytes(1, k).bytes(2, v));
    return this;
  }
  finish(): Buffer {
    return Buffer.concat(this.parts);
  }
}

function parseJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

const KIND: Record<number, string> = {
  [MessageType.Text]: "text",
  [MessageType.PrivateImage]: "image",
  [MessageType.Sticker]: "sticker",
  [MessageType.ShareVideo]: "video",
  [MessageType.System]: "system",
  [MessageType.Command]: "command",
};

export interface DmMessage {
  conversationId: string;
  conversationShortId: string;
  serverMessageId: string;
  index: string;
  type: number;
  kind: string;
  senderId: string;
  isSelf: boolean;
  text: string;
  reactions: Array<{ emoji: string; userIds: string[] }>;
  content: unknown;
  createdAt: number;
  clientMessageId: string;
  ext: Record<string, string>;
}

function parseReactions(m: Msg): Array<{ emoji: string; userIds: string[] }> {
  const byEmoji = new Map<string, Set<string>>();
  for (const p of m.msgs(MsgF.propertyList)) {
    const reactionKey = p.str(1);
    if (!reactionKey.startsWith(REACTION_PREFIX)) continue;
    const emoji = reactionKey === REACTION_LOVE_KEY ? REACTION_HEART : reactionKey.slice(REACTION_PREFIX.length);
    const uids = byEmoji.get(emoji) ?? new Set<string>();
    for (const item of p.msg(2)?.msgs(1) ?? []) uids.add(item.id(1));
    if (uids.size) byEmoji.set(emoji, uids);
  }
  return [...byEmoji].map(([emoji, uids]) => ({ emoji, userIds: [...uids] }));
}

function parseMessage(m: Msg, ownId: string): DmMessage {
  const type = m.num(MsgF.type);
  const content = parseJson(m.str(MsgF.content));
  const ext = m.map(MsgF.ext);
  const senderId = m.id(MsgF.sender);
  const text =
    type === MessageType.Text && content && typeof content === "object" && "text" in content
      ? String((content as { text?: unknown }).text ?? "")
      : "";
  return {
    conversationId: m.str(MsgF.conversationId),
    conversationShortId: m.id(MsgF.conversationShortId),
    serverMessageId: m.id(MsgF.serverMessageId),
    index: m.id(MsgF.indexInConversation),
    type,
    kind: KIND[type] ?? "other",
    senderId,
    isSelf: senderId === ownId,
    text,
    reactions: parseReactions(m),
    content,
    createdAt: m.num(MsgF.createTime),
    clientMessageId: ext["s:client_message_id"] ?? "",
    ext,
  };
}

function parseConversation(m: Msg, ownId: string) {
  const participants = (m.msg(6)?.msgs(1) ?? []).map((p) => p.id(1));
  return {
    conversationId: m.str(1),
    conversationShortId: m.id(2),
    participants,
    peerId: participants.find((p) => p !== ownId) ?? "",
  };
}

function reactionOps(
  msg: { reactions: Array<{ emoji: string; userIds: string[] }> },
  own: string,
  emoji: string | null,
): Array<{ op: number; key: string }> {
  const mine = msg.reactions.filter((r) => r.userIds.includes(own)).map((r) => r.emoji);
  const ops: Array<{ op: number; key: string }> = [];
  if (emoji && !mine.includes(emoji)) ops.push({ op: PropertyOp.Add, key: REACTION_PREFIX + emoji });
  for (const e of mine) {
    if (e === emoji) continue;
    ops.push({ op: PropertyOp.Remove, key: REACTION_PREFIX + e });
    if (e === REACTION_HEART) ops.push({ op: PropertyOp.Remove, key: REACTION_LOVE_KEY });
  }
  return ops;
}

export interface DmContextOptions {
  session: TiktokSession;
  ownId: string;
  fetchImpl: typeof fetch;
  timeoutMs?: number;
}

export class TiktokDm {
  private seq = 10_000;
  private readonly timeoutMs: number;

  constructor(private readonly options: DmContextOptions) {
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  private cookieHeader(): string {
    return cookieHeader(this.options.session.cookies);
  }

  private async im(path: string, cmd: number, body: Buffer, bodyField = cmd): Promise<Msg> {
    const origin = this.options.session.imApi || TIKTOK_IM_ORIGIN;
    const url = `${origin}${path}?aid=${AID_WEB}&version_code=1.0.0&app_name=tiktok_web&device_platform=web_pc`;
    const headers: Record<string, string> = {
      "User-Agent": TIKTOK_UA,
      Accept: "application/x-protobuf",
      "Content-Type": "application/x-protobuf",
      Referer: `${TIKTOK_ORIGIN}/`,
      Origin: TIKTOK_ORIGIN,
      Cookie: this.cookieHeader(),
    };
    if (path === "/v1/message/send") {
      Object.assign(headers, await ticketGuardHeaders(this.options.session.ticketGuard, path));
    }
    const request = new Writer()
      .int(1, cmd)
      .int(2, this.seq++)
      .bytes(3, SDK_VERSION)
      .bytes(4, "")
      .int(5, 3)
      .int(6, 0)
      .bytes(7, BUILD_NUMBER)
      .msg(8, new Writer().bytes(bodyField, body))
      .bytes(9, this.options.session.deviceId ?? "")
      .bytes(11, "web")
      .map(15, {
        aid: AID_WEB,
        app_name: "tiktok_web",
        channel: "web",
        device_platform: "web_pc",
        device_id: this.options.session.deviceId ?? "",
        user_is_login: "true",
        user_agent: TIKTOK_UA,
      })
      .int(18, 1)
      .finish();

    const response = await this.options.fetchImpl(url, {
      method: "POST",
      headers,
      body: request,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`TikTok IM ${path}: HTTP ${response.status}`);
    const raw = Buffer.from(await response.arrayBuffer());
    if (/json/i.test(response.headers.get("content-type") ?? "")) {
      let status: number | undefined;
      try {
        status = (JSON.parse(raw.toString("utf8")) as { status_code?: number }).status_code;
      } catch {
        // keep undefined
      }
      if (status === 7) {
        throw new Error(
          `${path}: TikTok blocked the session (status_code 7). A ticket-guard key is required for sending; reading still works.`,
        );
      }
      throw new Error(`${path}: unexpected JSON response (status_code ${String(status ?? "unknown")})`);
    }
    const parsed = Msg.tryParse(raw);
    if (!parsed) throw new Error(`${path}: response is not protobuf`);
    const status = parsed.num(Resp.status);
    if (status !== 0) {
      const desc = parsed.str(Resp.error);
      if (status === 200005) throw new Error(`${path}: session expired (200005), so you are signed out. Sign in to TikTok again in the MCP client (Claude Code: /mcp).`);
      throw new Error(`${path}: IM error ${status}${desc ? ` ${desc}` : ""}`);
    }
    return parsed.msg(Resp.body)?.msg(cmd) ?? parsed.msg(Resp.body)?.msg(bodyField) ?? Msg.parse(Buffer.alloc(0));
  }

  async getConversations(cursor = "0") {
    const ownId = this.options.ownId;
    const body = await this.im(
      "/v2/message/get_by_user_init",
      Cmd.GetMessagesByUserInit,
      new Writer().int(1, BigInt(cursor)).finish(),
    );
    return {
      messages: body.msgs(1).map((m) => parseMessage(m, ownId)),
      conversations: body.msgs(2).map((m) => parseConversation(m, ownId)),
      cursor: body.id(4),
      hasMore: body.num(5) === 1,
    };
  }

  async getMessages(
    conversationId: string,
    conversationShortId: string,
    options: { limit?: number; before?: string } = {},
  ) {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const before = options.before ? BigInt(options.before) : 9999999999999999n;
    const body = await this.im(
      "/v1/message/get_by_conversation",
      Cmd.GetMessagesByConversation,
      new Writer()
        .bytes(1, conversationId)
        .int(2, ConversationType.OneToOne)
        .int(3, BigInt(conversationShortId))
        .int(4, 1)
        .int(5, before)
        .int(6, limit)
        .finish(),
    );
    const messages = body.msgs(1).map((m) => parseMessage(m, this.options.ownId));
    return { messages, hasMore: messages.length >= limit };
  }

  async sendMessage(conversationId: string, conversationShortId: string, text: string) {
    const cid = crypto.randomUUID();
    const content = JSON.stringify({ aweType: 0, text });
    const body = new Writer()
      .bytes(1, conversationId)
      .int(2, ConversationType.OneToOne)
      .int(3, BigInt(conversationShortId))
      .bytes(4, content)
      .map(5, { "s:mentioned_users": "", "s:client_message_id": cid })
      .int(6, MessageType.Text)
      .bytes(7, "deprecated")
      .bytes(8, cid)
      .finish();
    await this.im("/v1/message/send", Cmd.SendMessage, body);
    return { clientMessageId: cid, note: "The message was accepted by TikTok." };
  }

  async markRead(conversationId: string, conversationShortId: string, index: string) {
    const body = new Writer()
      .bytes(1, conversationId)
      .int(2, BigInt(conversationShortId))
      .int(3, ConversationType.OneToOne)
      .int(4, BigInt(index))
      .int(11, 4)
      .finish();
    await this.im("/v3/conversation/mark_read", Cmd.MarkRead, body, MARK_READ_BODY_FIELD);
    return { ok: true };
  }

  async setReaction(
    message: {
      conversationId: string;
      conversationShortId: string;
      serverMessageId: string;
      clientMessageId?: string;
      reactions: Array<{ emoji: string; userIds: string[] }>;
    },
    emoji: string | null,
  ) {
    const own = this.options.ownId;
    const ops = reactionOps(message, own, emoji);
    if (ops.length === 0) return { ok: true, changed: false };
    const target = new Writer()
      .bytes(1, message.conversationId)
      .int(2, ConversationType.OneToOne)
      .int(3, BigInt(message.conversationShortId))
      .int(4, BigInt(message.serverMessageId))
      .bytes(5, message.clientMessageId ?? "");
    for (const op of ops) {
      target.msg(6, new Writer().int(1, op.op).bytes(2, op.key).bytes(4, own));
    }
    const body = new Writer().msg(1, target).bytes(2, "deprecated").finish();
    const response = await this.im("/v1/message/set_property", Cmd.SetMessageProperty, body);
    const status = response.num(1);
    if (status > 1) throw new Error(`/v1/message/set_property: TikTok rejected the reaction (status ${status})`);
    return { ok: true, status };
  }

  async getUsers(uids: string[]) {
    if (uids.length === 0) return [];
    const query = new URLSearchParams({
      aid: AID_WEB,
      app_name: "tiktok_web",
      device_platform: "web_pc",
      source: "im_chat",
      from_page: "message",
      user_ids: JSON.stringify(uids),
    });
    const response = await this.options.fetchImpl(`${TIKTOK_ORIGIN}/tiktok/v1/im/user/profile/?${query}`, {
      headers: {
        "User-Agent": TIKTOK_UA,
        Accept: "application/json, text/plain, */*",
        Referer: `${TIKTOK_ORIGIN}/messages`,
        Cookie: this.cookieHeader(),
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`TikTok user profile: HTTP ${response.status}`);
    const body = (await response.json()) as {
      status_code?: number;
      users?: Array<{ im_user_profile?: Record<string, unknown> }>;
    };
    if (body.status_code) throw new Error(`TikTok user profile: status ${body.status_code}`);
    return (body.users ?? []).map(({ im_user_profile: p = {} }) => ({
      uid: String(p.user_id_str ?? ""),
      uniqueId: String(p.unique_id ?? ""),
      nickname: String(p.nick_name ?? ""),
    }));
  }
}
