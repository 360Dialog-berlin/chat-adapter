import {
  extractCard,
  extractFiles,
  extractPostableAttachments,
  NetworkError,
  ValidationError,
} from "@chat-adapter/shared";
import {
  WhatsAppAdapter,
  WhatsAppApiError,
  type WhatsAppMediaResponse,
  type WhatsAppRawMessage,
} from "@chat-adapter/whatsapp";
import type {
  AdapterPostableMessage,
  ChatInstance,
  Logger,
  RawMessage,
  WebhookOptions,
} from "chat";
import { ConsoleLogger, convertEmojiPlaceholders } from "chat";
import { cardToList } from "./lists";
import { isValidSignature, SIGNATURE_HEADER } from "./signature";

export { cardToList, type WhatsAppListMessage } from "./lists";

export { isValidSignature, SIGNATURE_HEADER } from "./signature";
export {
  WhatsAppApiError,
  type WhatsAppRawMessage,
  type WhatsAppTemplateComponent,
  type WhatsAppTemplateMessage,
  type WhatsAppThreadId,
} from "@chat-adapter/whatsapp";

/** 360Dialog Messaging API (Cloud API) */
export const DEFAULT_API_URL = "https://waba-v2.360dialog.io";

/** A credential, or a function that returns it. Functions are called on every request. */
export type Credential = string | (() => string | Promise<string>);

/** Meta error code for a free-form message sent outside the 24-hour window */
export const WINDOW_CLOSED_ERROR_CODE = 131_047;

/** A delivery report from `value.statuses[]` of a 360Dialog webhook */
export interface D360StatusUpdate {
  /** ID of the message you sent (`wamid.…`) */
  messageId: string;
  status: "sent" | "delivered" | "read" | "failed" | (string & {});
  /** When the status changed */
  timestamp: Date;
  /** Phone number of the recipient, when visible to the business */
  recipientId?: string;
  /** Business-Scoped User ID of the recipient */
  recipientUserId?: string;
  /** Phone number ID of the business number that sent the message */
  phoneNumberId?: string;
  /** Chat SDK thread ID of the conversation, when the recipient is known */
  threadId?: string;
  /** Errors Meta reported for a failed message */
  errors?: Array<{ code?: number; title?: string; message?: string; details?: string }>;
  /** True when the message failed because the 24-hour customer service window was closed */
  windowClosed: boolean;
  /** The raw status object */
  raw: Record<string, unknown>;
}

export interface D360AdapterConfig {
  /**
   * Channel API key, sent as `D360-API-KEY`. A function is called on every
   * request, so keys can rotate. Defaults to `D360_API_KEY`.
   */
  apiKey?: Credential;
  /**
   * Platform secret that signs webhooks (`x-360dialog-signature`). A function is called
   * on every webhook. Defaults to `D360_WEBHOOK_SECRET`.
   */
  webhookSecret?: Credential;
  /**
   * Set to `false` to accept unsigned webhooks. Only do this for local
   * testing: Anyone who knows the URL can then post fake messages to your bot.
   * Defaults to `true`, or to `false` when `D360_VERIFY_SIGNATURES=false`.
   */
  verifySignatures?: boolean;
  /**
   * Meta phone number ID of your number. Optional: When it's missing, the
   * adapter learns it from the first webhook, or from `GET /health_status`
   * when it's needed earlier (for example to open a DM). Defaults to
   * `D360_PHONE_NUMBER_ID`.
   */
  phoneNumberId?: string;
  /** Messaging API base URL. Defaults to `D360_API_URL` or `https://waba-v2.360dialog.io`. */
  apiUrl?: string;
  /** Bot display name. Defaults to `D360_BOT_USERNAME` or `"whatsapp-bot"`. */
  userName?: string;
  /** Called for every delivery report (sent, delivered, read, failed) */
  onStatus?: (status: D360StatusUpdate) => void | Promise<void>;
  logger?: Logger;
}

/**
 * Thrown when a free-form message is sent outside the 24-hour customer
 * service window. Only template messages can be sent then: Use
 * `adapter.sendTemplate()`.
 */
export class WindowClosedError extends WhatsAppApiError {
  constructor(status: number, body: string) {
    super(
      "The 24-hour customer service window for this user is closed, so only template messages can be sent. Use sendTemplate()",
      status,
      body
    );
    this.name = "WindowClosedError";
  }
}

const PLACEHOLDER = "unused";
const PHONE_NUMBER_ID = /^\d+$/;
const MAX_MEDIA_REDIRECTS = 3;

async function resolveCredential(credential: Credential): Promise<string> {
  const value = typeof credential === "function" ? await credential() : credential;
  if (!value) {
    throw new ValidationError("whatsapp", "A 360Dialog credential resolved to an empty value");
  }
  return value;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map(asRecord).filter((v): v is JsonRecord => !!v) : [];
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

/**
 * Chat SDK adapter for WhatsApp through 360dialog.
 *
 * It extends `@chat-adapter/whatsapp` and keeps its message parsing, cards,
 * media handling and templates. Only the transport changes: Requests go to
 * the 360Dialog Messaging API with `D360-API-KEY`, and webhooks are verified
 * with `x-360dialog-signature` instead of Meta's app secret.
 */
export class D360Adapter extends WhatsAppAdapter {
  protected readonly apiKey: Credential;
  protected readonly webhookSecret: Credential | undefined;
  protected readonly verifySignatures: boolean;
  protected readonly apiUrl: string;
  protected readonly onStatus?: D360AdapterConfig["onStatus"];
  private phoneNumberIdLookup: Promise<string> | null = null;

  constructor(
    config: D360AdapterConfig & {
      apiKey: Credential;
      logger: Logger;
      userName: string;
    }
  ) {
    super({
      // The base class needs these Meta credentials. They are never used:
      // every method that would send them is overridden below.
      accessToken: PLACEHOLDER,
      appSecret: PLACEHOLDER,
      verifyToken: PLACEHOLDER,
      phoneNumberId: config.phoneNumberId ?? "",
      apiUrl: config.apiUrl ?? DEFAULT_API_URL,
      logger: config.logger,
      userName: config.userName,
    });
    this.apiKey = config.apiKey;
    this.webhookSecret = config.webhookSecret;
    this.verifySignatures = config.verifySignatures ?? true;
    this.apiUrl = (config.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
    this.onStatus = config.onStatus;

    if (this.verifySignatures && !this.webhookSecret) {
      throw new ValidationError(
        "whatsapp",
        "webhookSecret is required to verify 360Dialog webhooks. Set D360_WEBHOOK_SECRET, or pass verifySignatures: false for local testing only."
      );
    }
    if (!this.verifySignatures) {
      this.logger.warn(
        "360Dialog webhook signatures are not verified. Anyone who knows the webhook URL can post messages to this bot."
      );
    }
  }

  override async initialize(chat: ChatInstance): Promise<void> {
    await super.initialize(chat);
    this._botUserId = this.phoneNumberId || null;
  }

  /**
   * Handle a 360Dialog webhook. Verifies `x-360dialog-signature` over the raw
   * body, reports delivery statuses to `onStatus`, then lets the base adapter
   * turn messages into Chat SDK events.
   */
  override async handleWebhook(request: Request, options?: WebhookOptions): Promise<Response> {
    if (request.method === "GET" || request.method === "HEAD") {
      // 360Dialog has no verification challenge. Answer health checks.
      return new Response("ok", { status: 200 });
    }
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    const body = await request.text();

    if (this.verifySignatures) {
      let secret: string;
      try {
        secret = await resolveCredential(this.webhookSecret as Credential);
      } catch (error) {
        this.logger.error("Could not resolve the 360Dialog webhook secret", { error });
        return new Response("Webhook secret unavailable", { status: 500 });
      }
      if (!isValidSignature(body, request.headers.get(SIGNATURE_HEADER), secret)) {
        this.logger.warn("Rejected 360Dialog webhook with a missing or invalid signature");
        return new Response("Invalid signature", { status: 401 });
      }
    }

    let payload: JsonRecord | undefined;
    try {
      payload = asRecord(JSON.parse(body));
    } catch {
      // The base adapter answers invalid JSON with 400.
    }
    if (payload) {
      this.learnPhoneNumberId(payload);
      await this.dispatchStatuses(payload, options);
    }

    // The body was read above, so hand the base adapter a fresh request.
    return super.handleWebhook(
      new Request(request.url, { method: "POST", headers: request.headers, body }),
      options
    );
  }

  /**
   * The signature was checked in {@link handleWebhook} with the 360Dialog
   * header and secret. The base adapter calls this with Meta's header, which
   * 360Dialog doesn't send.
   */
  protected override verifySignature(_body: string, _signature: string | null): boolean {
    return true;
  }

  protected learnPhoneNumberId(payload: JsonRecord): void {
    if (this.phoneNumberId) {
      return;
    }
    for (const entry of asArray(payload.entry)) {
      for (const change of asArray(entry.changes)) {
        const id = str(asRecord(asRecord(change.value)?.metadata)?.phone_number_id);
        if (id && PHONE_NUMBER_ID.test(id)) {
          this.setPhoneNumberId(id);
          return;
        }
      }
    }
  }

  protected async dispatchStatuses(payload: JsonRecord, options?: WebhookOptions): Promise<void> {
    for (const entry of asArray(payload.entry)) {
      for (const change of asArray(entry.changes)) {
        const value = asRecord(change.value);
        const phoneNumberId = str(asRecord(value?.metadata)?.phone_number_id);
        for (const raw of asArray(value?.statuses)) {
          const status = this.parseStatus(raw, phoneNumberId);
          if (status.windowClosed) {
            this.logger.warn(
              "WhatsApp message failed: The 24-hour customer service window is closed. Send a template message with sendTemplate() instead.",
              { messageId: status.messageId, threadId: status.threadId }
            );
          } else if (status.status === "failed") {
            this.logger.warn("WhatsApp message failed", {
              messageId: status.messageId,
              errors: status.errors,
            });
          }
          if (!this.onStatus) {
            continue;
          }
          const task = Promise.resolve()
            .then(() => this.onStatus?.(status))
            .catch((error: unknown) => this.logger.error("onStatus handler failed", { error }));
          if (options?.waitUntil) {
            options.waitUntil(task);
          } else {
            await task;
          }
        }
      }
    }
  }

  protected parseStatus(raw: JsonRecord, phoneNumberId?: string): D360StatusUpdate {
    const errors = asArray(raw.errors).map((e) => ({
      code: typeof e.code === "number" ? e.code : Number(e.code) || undefined,
      title: str(e.title),
      message: str(e.message),
      details: str(asRecord(e.error_data)?.details),
    }));
    const recipientId = str(raw.recipient_id);
    const recipientUserId = str(raw.recipient_user_id);
    const user = recipientId ?? recipientUserId;
    const seconds = Number(raw.timestamp);
    return {
      messageId: String(raw.id ?? ""),
      status: String(raw.status ?? ""),
      timestamp: Number.isFinite(seconds) ? new Date(seconds * 1000) : new Date(),
      recipientId,
      recipientUserId,
      phoneNumberId,
      threadId:
        phoneNumberId && user ? this.encodeThreadId({ phoneNumberId, userWaId: user }) : undefined,
      errors: errors.length ? errors : undefined,
      windowClosed: errors.some((e) => e.code === WINDOW_CLOSED_ERROR_CODE),
      raw,
    };
  }

  /**
   * The base class reads `phoneNumberId` in several places, so keep it in one
   * field once it's known instead of overriding each of them.
   */
  protected setPhoneNumberId(id: string): void {
    (this as unknown as { phoneNumberId: string }).phoneNumberId = id;
    this._botUserId = id;
  }

  /** The phone number ID from config, a webhook, or `GET /health_status` */
  async getPhoneNumberId(): Promise<string> {
    if (this.phoneNumberId) {
      return this.phoneNumberId;
    }
    this.phoneNumberIdLookup ??= this.fetchPhoneNumberId().finally(() => {
      this.phoneNumberIdLookup = null;
    });
    return this.phoneNumberIdLookup;
  }

  private async fetchPhoneNumberId(): Promise<string> {
    const health = await this.d360Fetch<JsonRecord>("GET", "/health_status");
    const id =
      str(health.id) ??
      str(
        asArray(asRecord(health.health_status)?.entities).find(
          (e) => e.entity_type === "PHONE_NUMBER"
        )?.id
      );
    if (!(id && PHONE_NUMBER_ID.test(id))) {
      throw new NetworkError("whatsapp", "GET /health_status returned no phone number ID");
    }
    this.setPhoneNumberId(id);
    return id;
  }

  override async openDM(userId: string): Promise<string> {
    const phoneNumberId = await this.getPhoneNumberId();
    return this.encodeThreadId({ phoneNumberId, userWaId: userId });
  }

  /**
   * Send cards that fit a WhatsApp list (a select, or 4 to 10 buttons) as a
   * list message. Everything else goes through the base adapter.
   */
  protected override async send(
    threadId: string,
    message: AdapterPostableMessage,
    replyId?: string
  ): Promise<RawMessage<WhatsAppRawMessage>> {
    const card = extractCard(message);
    const hasMedia =
      extractFiles(message).length > 0 || extractPostableAttachments(message).length > 0;
    const list = card && !hasMedia ? cardToList(card) : null;
    if (!list) {
      return super.send(threadId, message, replyId);
    }
    const thread = this.decodeOutboundThreadId(threadId);
    const interactive = JSON.parse(
      convertEmojiPlaceholders(JSON.stringify(list), "whatsapp")
    ) as typeof list;
    return this.sendInteractiveMessage(
      threadId,
      thread,
      interactive,
      replyId,
      await this.recipient(threadId, thread)
    );
  }

  /**
   * The base adapter calls Graph paths like `/{phone-number-id}/messages`.
   * 360Dialog keys the number by API key, so the ID is dropped.
   */
  protected toD360Path(graphPath: string): string {
    const match = /^\/[^/]+\/(messages|media)$/.exec(graphPath);
    return match ? `/${match[1]}` : graphPath;
  }

  protected override graphApiRequest<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.d360Fetch<T>("POST", this.toD360Path(path), body);
  }

  protected override graphApiUpload<T = unknown>(path: string, formData: FormData): Promise<T> {
    return this.d360Fetch<T>("POST", this.toD360Path(path), formData);
  }

  protected async d360Fetch<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown
  ): Promise<T> {
    const apiKey = await resolveCredential(this.apiKey);
    const headers: Record<string, string> = { "D360-API-KEY": apiKey };
    let payload: BodyInit | undefined;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await fetch(`${this.apiUrl}${path}`, { method, headers, body: payload });
    } catch (error) {
      this.logger.error("360Dialog request failed", { path, error });
      throw new NetworkError(
        "whatsapp",
        `360Dialog request to ${path} failed`,
        error instanceof Error ? error : undefined
      );
    }

    const text = await response.text();
    if (!response.ok) {
      this.logger.error("360Dialog API error", { path, status: response.status, body: text });
      const error = new WhatsAppApiError("360Dialog API error", response.status, text);
      if (error.errorCode === WINDOW_CLOSED_ERROR_CODE) {
        throw new WindowClosedError(response.status, text);
      }
      throw error;
    }
    try {
      return (text ? JSON.parse(text) : {}) as T;
    } catch (error) {
      throw new NetworkError(
        "whatsapp",
        `360Dialog response from ${path} was not valid JSON`,
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * Download inbound media. `GET /{media-id}` returns a Meta CDN URL; 360Dialog
   * serves the same path and query on its own host with `D360-API-KEY`. The
   * key is only ever sent to the 360Dialog host, never along a redirect to
   * another one.
   */
  override async downloadMedia(mediaId: string): Promise<Buffer> {
    if (!/^\d+$/.test(mediaId)) {
      throw new ValidationError("whatsapp", `Invalid media ID: ${mediaId}`);
    }
    const info = await this.d360Fetch<WhatsAppMediaResponse>("GET", `/${mediaId}`);
    if (!info.url) {
      throw new NetworkError("whatsapp", `360Dialog returned no URL for media ${mediaId}`);
    }
    const cdn = new URL(info.url.replace(/\\/g, ""));
    let target = new URL(`${cdn.pathname}${cdn.search}`, this.apiUrl);
    const apiOrigin = new URL(this.apiUrl).origin;

    for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
      const headers: Record<string, string> = {};
      if (target.origin === apiOrigin) {
        headers["D360-API-KEY"] = await resolveCredential(this.apiKey);
      }
      let response: Response;
      try {
        response = await fetch(target, { headers, redirect: "manual" });
      } catch (error) {
        throw new NetworkError(
          "whatsapp",
          `Failed to download media ${mediaId}`,
          error instanceof Error ? error : undefined
        );
      }
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        target = new URL(location, target);
        continue;
      }
      if (!response.ok) {
        throw new NetworkError(
          "whatsapp",
          `Failed to download media ${mediaId}: ${response.status}`
        );
      }
      return Buffer.from(await response.arrayBuffer());
    }
    throw new NetworkError("whatsapp", `Too many redirects downloading media ${mediaId}`);
  }
}

/**
 * Create a 360Dialog WhatsApp adapter.
 *
 * @example
 * ```ts
 * import { Chat } from "chat";
 * import { createD360Adapter } from "@360dialog/chat-adapter";
 * import { createRedisState } from "@chat-adapter/state-redis";
 *
 * const bot = new Chat({
 *   userName: "my-bot",
 *   adapters: { whatsapp: createD360Adapter() },
 *   state: createRedisState(),
 * });
 * ```
 */
export function createD360Adapter(config?: D360AdapterConfig): D360Adapter {
  const env = typeof process === "undefined" ? {} : process.env;
  const logger = config?.logger ?? new ConsoleLogger("info").child("360Dialog");

  const apiKey = config?.apiKey ?? env.D360_API_KEY;
  if (!apiKey) {
    throw new ValidationError(
      "whatsapp",
      "apiKey is required. Set D360_API_KEY or pass apiKey. Create one in the 360Dialog Hub: https://docs.360dialog.com/docs/hub/api-key"
    );
  }

  return new D360Adapter({
    apiKey,
    webhookSecret: config?.webhookSecret ?? env.D360_WEBHOOK_SECRET,
    verifySignatures: config?.verifySignatures ?? env.D360_VERIFY_SIGNATURES !== "false",
    phoneNumberId: config?.phoneNumberId ?? env.D360_PHONE_NUMBER_ID,
    apiUrl: config?.apiUrl ?? env.D360_API_URL,
    userName: config?.userName ?? env.D360_BOT_USERNAME ?? "whatsapp-bot",
    onStatus: config?.onStatus,
    logger,
  });
}

/**
 * Set the number's webhook to `url` with `POST /v1/configs/webhook`, replacing
 * the current one.
 */
export async function registerWebhook(options: {
  url: string;
  apiKey?: Credential;
  apiUrl?: string;
  headers?: Record<string, string>;
}): Promise<void> {
  const env = typeof process === "undefined" ? {} : process.env;
  const credential = options.apiKey ?? env.D360_API_KEY;
  if (!credential) {
    throw new ValidationError("whatsapp", "apiKey is required. Set D360_API_KEY or pass apiKey.");
  }
  const apiKey = await resolveCredential(credential);
  const base = (options.apiUrl ?? env.D360_API_URL ?? DEFAULT_API_URL).replace(/\/+$/, "");
  const response = await fetch(`${base}/v1/configs/webhook`, {
    method: "POST",
    headers: { "D360-API-KEY": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      url: options.url,
      ...(options.headers ? { headers: options.headers } : {}),
    }),
  });
  if (!response.ok) {
    throw new WhatsAppApiError("Could not set the 360Dialog webhook", response.status, await response.text());
  }
}
