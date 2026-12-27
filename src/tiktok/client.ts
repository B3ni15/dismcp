import { redactToken, toolError } from "../auth";
import type { ToolResult } from "../mcp/service";

const TIKTOK_API_BASE = "https://open.tiktokapis.com/v2";
const TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
// shortcut: one streamed request, 64 MB at most; split into chunks if longer videos are needed.
const MAX_VIDEO_BYTES = 64_000_000;
const VIDEO_TYPES: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };

function videoType(response: Response, url: URL): string | null {
  const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (Object.values(VIDEO_TYPES).includes(type)) return type;
  if (type && type !== "application/octet-stream" && type !== "binary/octet-stream") return null;
  return VIDEO_TYPES[url.pathname.split(".").pop()!.toLowerCase()] ?? null;
}

/** Client for TikTok's official API. The token lives only as long as this instance. */
export class TiktokClient {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private fail(text: string): ToolResult {
    return { ok: false, result: toolError(redactToken(text, this.token)) };
  }

  async request(path: string, options: { fields?: readonly string[]; body?: unknown } = {}): Promise<ToolResult> {
    const url = new URL(TIKTOK_API_BASE + path);
    if (options.fields) url.searchParams.set("fields", options.fields.join(","));

    let status: number;
    let body: { data?: unknown; error?: { code?: string; message?: string } };
    try {
      const { fetchImpl } = this;
      const response = await fetchImpl(url.href, {
        method: options.body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json; charset=UTF-8" },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = response.status;
      body = (await response.json()) as typeof body;
    } catch (error) {
      return this.fail(`Could not reach the TikTok API: ${error instanceof Error ? error.message : String(error)}`);
    }

    const code = body.error?.code ?? "unknown";
    if (status === 200 && code === "ok") return { ok: true, data: body.data ?? null };
    const detail = `TikTok API error (HTTP ${status}, ${code}): ${body.error?.message ?? ""}`;
    if (code === "access_token_invalid") {
      return this.fail(`${detail} Ask the user to sign in to TikTok again in their MCP client.`);
    }
    if (code === "scope_not_authorized" || code === "scope_permission_missed") {
      return this.fail(`${detail} The user did not allow this when signing in. They can sign in again and allow it.`);
    }
    if (code === "spam_risk_too_many_pending_share") {
      return this.fail(`${detail} Ask the user to post or discard their waiting drafts in TikTok first.`);
    }
    if (status === 429) return this.fail(`${detail} Wait a minute. Do not retry in a loop.`);
    return this.fail(detail);
  }

  /** Streams a video from a public link to the user's TikTok drafts. */
  async uploadDraft(videoUrl: string): Promise<ToolResult> {
    const source = URL.canParse(videoUrl) ? new URL(videoUrl) : null;
    if (source?.protocol !== "https:") return this.fail("video_url must be a public https link to a video file.");

    const { fetchImpl } = this;
    let video: Response;
    try {
      video = await fetchImpl(source.href, {
        headers: { "Accept-Encoding": "identity" },
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
    } catch (error) {
      return this.fail(`Could not download the video: ${error instanceof Error ? error.message : String(error)}`);
    }
    const size = Number(video.headers.get("content-length"));
    const type = videoType(video, source);
    let problem: string | null = null;
    if (!video.ok || !video.body) problem = `The video link answered HTTP ${video.status}.`;
    else if (!type) problem = "The link is not an MP4, MOV or WebM file. It must point to the file itself, not to a page.";
    else if (!size) problem = "The video link does not tell the file size, so it cannot be sent to TikTok.";
    else if (size > MAX_VIDEO_BYTES) problem = "The video is larger than 64 MB.";
    if (problem) {
      await video.body?.cancel();
      return this.fail(problem);
    }

    const started = await this.request("/post/publish/inbox/video/init/", {
      body: { source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: size, total_chunk_count: 1 } },
    });
    if (!started.ok) {
      await video.body!.cancel();
      return started;
    }

    const { publish_id: publishId, upload_url: uploadUrl } = started.data as { publish_id: string; upload_url: string };
    try {
      const sent = await fetchImpl(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": type!,
          "Content-Length": String(size),
          "Content-Range": `bytes 0-${size - 1}/${size}`,
        },
        body: video.body!.pipeThrough(new FixedLengthStream(size)),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
      if (!sent.ok) return this.fail(`TikTok did not accept the video file (HTTP ${sent.status}).`);
    } catch (error) {
      return this.fail(`The upload to TikTok broke off: ${error instanceof Error ? error.message : String(error)}`);
    }
    return {
      ok: true,
      data: {
        publish_id: publishId,
        next_step: "TikTok sends the user a notification. They finish and post the video in the TikTok app.",
      },
    };
  }
}
