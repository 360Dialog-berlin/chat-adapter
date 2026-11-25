import { createHmac } from "node:crypto";
import { ValidationError } from "@chat-adapter/shared";
import { createMockChatInstance, createMockLogger } from "@chat-adapter/tests";
import { Actions, Button, Card, CardText, Select, SelectOption } from "chat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cardToList,
  createD360Adapter,
  D360Adapter,
  type D360AdapterConfig,
  type D360StatusUpdate,
  isValidSignature,
  registerWebhook,
  WindowClosedError,
} from "./index";

const SECRET = "webhook-secret";
const PHONE_NUMBER_ID = "106540352242922";
const USER = "491701234567";

function makeAdapter(config: Partial<D360AdapterConfig> = {}): D360Adapter {
  return new D360Adapter({
    apiKey: "test-key",
    webhookSecret: SECRET,
    phoneNumberId: PHONE_NUMBER_ID,
    userName: "bot",
    logger: createMockLogger(),
    ...config,
  });
}

function envelope(value: Record<string, unknown>) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "4915199999999", phone_number_id: PHONE_NUMBER_ID },
              ...value,
            },
          },
        ],
      },
    ],
  };
}

const inbound = envelope({
  contacts: [{ profile: { name: "Jane" }, wa_id: USER }],
  messages: [
    { from: USER, id: "wamid.in1", timestamp: "1720000000", type: "text", text: { body: "hello" } },
  ],
});

function sign(body: string, secret = SECRET): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function webhook(payload: unknown, signature?: string | null): Request {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== null) {
    headers["x-360dialog-signature"] = signature ?? sign(body);
  }
  return new Request("https://bot.example.com/api/webhooks/whatsapp", {
    method: "POST",
    headers,
    body,
  });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("isValidSignature", () => {
  const body = '{"a":1}';
  it("accepts the hex HMAC with or without sha256=", () => {
    expect(isValidSignature(body, sign(body), SECRET)).toBe(true);
    expect(isValidSignature(body, `sha256=${sign(body).toUpperCase()}`, SECRET)).toBe(true);
  });
  it("rejects wrong, malformed and missing signatures", () => {
    expect(isValidSignature(body, sign(body, "other"), SECRET)).toBe(false);
    expect(isValidSignature(body, "zz", SECRET)).toBe(false);
    expect(isValidSignature(body, null, SECRET)).toBe(false);
    expect(isValidSignature(body, sign(body), "")).toBe(false);
  });
});

describe("webhook verification", () => {
  it("processes a correctly signed message", async () => {
    const adapter = makeAdapter();
    const chat = createMockChatInstance();
    await adapter.initialize(chat);

    const response = await adapter.handleWebhook(webhook(inbound));

    expect(response.status).toBe(200);
    expect(chat.processMessage).toHaveBeenCalledOnce();
    const [, threadId, message] = vi.mocked(chat.processMessage).mock.calls[0] ?? [];
    expect(threadId).toBe(`whatsapp:${PHONE_NUMBER_ID}:${USER}`);
    expect((message as { text: string }).text).toBe("hello");
  });

  it("rejects a wrong signature with 401 and does not process it", async () => {
    const adapter = makeAdapter();
    const chat = createMockChatInstance();
    await adapter.initialize(chat);

    const response = await adapter.handleWebhook(webhook(inbound, sign("x", "other")));

    expect(response.status).toBe(401);
    expect(chat.processMessage).not.toHaveBeenCalled();
  });

  it("rejects a missing signature with 401", async () => {
    const adapter = makeAdapter();
    const chat = createMockChatInstance();
    await adapter.initialize(chat);

    const response = await adapter.handleWebhook(webhook(inbound, null));

    expect(response.status).toBe(401);
    expect(chat.processMessage).not.toHaveBeenCalled();
  });

  it("resolves a function webhook secret on every webhook", async () => {
    const secret = vi.fn(async () => SECRET);
    const adapter = makeAdapter({ webhookSecret: secret });
    await adapter.initialize(createMockChatInstance());

    await adapter.handleWebhook(webhook(inbound));
    await adapter.handleWebhook(webhook(inbound));

    expect(secret).toHaveBeenCalledTimes(2);
  });

  it("requires a webhook secret unless verification is turned off", () => {
    expect(() => makeAdapter({ webhookSecret: undefined })).toThrow(ValidationError);
    expect(() => makeAdapter({ webhookSecret: undefined, verifySignatures: false })).not.toThrow();
  });

  it("accepts unsigned webhooks when verification is off", async () => {
    const adapter = makeAdapter({ webhookSecret: undefined, verifySignatures: false });
    const chat = createMockChatInstance();
    await adapter.initialize(chat);

    const response = await adapter.handleWebhook(webhook(inbound, null));

    expect(response.status).toBe(200);
    expect(chat.processMessage).toHaveBeenCalledOnce();
  });

  it("answers GET health checks without a Meta challenge", async () => {
    const response = await makeAdapter().handleWebhook(
      new Request("https://bot.example.com/api/webhooks/whatsapp")
    );
    expect(response.status).toBe(200);
  });
});

describe("sending", () => {
  it("posts to /messages with D360-API-KEY and no phone number ID in the path", async () => {
    fetchMock.mockResolvedValue(json({ messages: [{ id: "wamid.out" }] }));
    const adapter = makeAdapter();
    await adapter.initialize(createMockChatInstance());

    await adapter.postMessage(`whatsapp:${PHONE_NUMBER_ID}:${USER}`, "hi there");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://waba-v2.360dialog.io/messages");
    expect((init.headers as Record<string, string>)["D360-API-KEY"]).toBe("test-key");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(init.body as string)).toMatchObject({
      messaging_product: "whatsapp",
      to: USER,
      type: "text",
      text: { body: "hi there" },
    });
  });

  it("resolves a function API key on every request", async () => {
    fetchMock.mockImplementation(async () => json({ messages: [{ id: "wamid.out" }] }));
    let n = 0;
    const adapter = makeAdapter({ apiKey: () => `key-${++n}` });
    await adapter.initialize(createMockChatInstance());
    const thread = `whatsapp:${PHONE_NUMBER_ID}:${USER}`;

    await adapter.postMessage(thread, "one");
    await adapter.postMessage(thread, "two");

    const keys = fetchMock.mock.calls.map(
      ([, init]) => ((init as RequestInit).headers as Record<string, string>)["D360-API-KEY"]
    );
    expect(keys).toEqual(["key-1", "key-2"]);
  });

  it("sends templates", async () => {
    fetchMock.mockResolvedValue(json({ messages: [{ id: "wamid.t" }] }));
    const adapter = makeAdapter();
    await adapter.initialize(createMockChatInstance());

    await adapter.sendTemplate(`whatsapp:${PHONE_NUMBER_ID}:${USER}`, {
      name: "hello_world",
      language: "en_US",
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://waba-v2.360dialog.io/messages");
    expect(JSON.parse(init.body as string)).toMatchObject({
      type: "template",
      template: { name: "hello_world", language: { code: "en_US" } },
    });
  });

  it("throws WindowClosedError when the 24-hour window is closed", async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          error: {
            code: 131047,
            message: "Re-engagement message",
            error_data: { details: "Message failed to send because more than 24 hours have passed" },
          },
        },
        400
      )
    );
    const adapter = makeAdapter();
    await adapter.initialize(createMockChatInstance());

    const send = adapter.postMessage(`whatsapp:${PHONE_NUMBER_ID}:${USER}`, "late");

    await expect(send).rejects.toBeInstanceOf(WindowClosedError);
    await expect(send).rejects.toThrow(/sendTemplate/);
  });

  it("uploads media to /media", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: "999" }))
      .mockResolvedValueOnce(json({ messages: [{ id: "wamid.m" }] }));
    const adapter = makeAdapter();
    await adapter.initialize(createMockChatInstance());

    await adapter.postMessage(`whatsapp:${PHONE_NUMBER_ID}:${USER}`, {
      markdown: "a file",
      files: [{ data: Buffer.from("png"), filename: "a.png", mimeType: "image/png" }],
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://waba-v2.360dialog.io/media");
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).body).toBeInstanceOf(FormData);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://waba-v2.360dialog.io/messages");
  });
});

describe("status updates", () => {
  const statuses = envelope({
    statuses: [
      { id: "wamid.a", status: "delivered", timestamp: "1720000100", recipient_id: USER },
      {
        id: "wamid.b",
        status: "failed",
        timestamp: "1720000200",
        recipient_id: USER,
        errors: [{ code: 131047, title: "Re-engagement message" }],
      },
    ],
  });

  it("reports each status to onStatus", async () => {
    const seen: D360StatusUpdate[] = [];
    const adapter = makeAdapter({ onStatus: (s) => void seen.push(s) });
    await adapter.initialize(createMockChatInstance());

    const response = await adapter.handleWebhook(webhook(statuses));

    expect(response.status).toBe(200);
    expect(seen.map((s) => [s.messageId, s.status, s.windowClosed])).toEqual([
      ["wamid.a", "delivered", false],
      ["wamid.b", "failed", true],
    ]);
    expect(seen[0]?.threadId).toBe(`whatsapp:${PHONE_NUMBER_ID}:${USER}`);
    expect(seen[0]?.timestamp.toISOString()).toBe(new Date(1720000100 * 1000).toISOString());
  });

  it("hands status work to waitUntil when given", async () => {
    const adapter = makeAdapter({ onStatus: () => undefined });
    await adapter.initialize(createMockChatInstance());
    const waitUntil = vi.fn();

    await adapter.handleWebhook(webhook(statuses), { waitUntil });

    expect(waitUntil).toHaveBeenCalledTimes(2);
  });

  it("does not let a failing onStatus break the webhook", async () => {
    const adapter = makeAdapter({
      onStatus: () => {
        throw new Error("boom");
      },
    });
    await adapter.initialize(createMockChatInstance());

    const response = await adapter.handleWebhook(webhook(statuses));

    expect(response.status).toBe(200);
  });
});

describe("media download", () => {
  it("moves the CDN URL to the 360Dialog host and sends the key only there", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          id: "123",
          mime_type: "image/jpeg",
          url: "https:\\/\\/lookaside.fbsbx.com\\/whatsapp_business\\/attachments\\/?mid=123&ext=1&hash=AT",
        })
      )
      .mockResolvedValueOnce(new Response("bytes"));
    const adapter = makeAdapter();

    const data = await adapter.downloadMedia("123");

    expect(data.toString()).toBe("bytes");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://waba-v2.360dialog.io/123");
    const [target, init] = fetchMock.mock.calls[1] as [URL, RequestInit];
    expect(String(target)).toBe(
      "https://waba-v2.360dialog.io/whatsapp_business/attachments/?mid=123&ext=1&hash=AT"
    );
    expect((init.headers as Record<string, string>)["D360-API-KEY"]).toBe("test-key");
  });

  it("drops the API key when redirected to another host", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ id: "123", url: "https://lookaside.fbsbx.com/x?y=1" }))
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "https://storage.example.com/f" } })
      )
      .mockResolvedValueOnce(new Response("bytes"));
    const adapter = makeAdapter();

    await adapter.downloadMedia("123");

    const [target, init] = fetchMock.mock.calls[2] as [URL, RequestInit];
    expect(String(target)).toBe("https://storage.example.com/f");
    expect((init.headers as Record<string, string>)["D360-API-KEY"]).toBeUndefined();
  });

  it("rejects non-numeric media IDs", async () => {
    await expect(makeAdapter().downloadMedia("../x")).rejects.toThrow(ValidationError);
  });
});

describe("phone number ID", () => {
  it("learns it from the first webhook", async () => {
    const adapter = makeAdapter({ phoneNumberId: undefined });
    await adapter.initialize(createMockChatInstance());

    await adapter.handleWebhook(webhook(inbound));

    expect(adapter.botUserId).toBe(PHONE_NUMBER_ID);
    expect(await adapter.openDM(USER)).toBe(`whatsapp:${PHONE_NUMBER_ID}:${USER}`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("looks it up from /health_status once when needed earlier", async () => {
    fetchMock.mockResolvedValue(json({ id: PHONE_NUMBER_ID, health_status: {} }));
    const adapter = makeAdapter({ phoneNumberId: undefined });

    const [a, b] = await Promise.all([adapter.openDM(USER), adapter.openDM("15551234567")]);

    expect(a).toBe(`whatsapp:${PHONE_NUMBER_ID}:${USER}`);
    expect(b).toBe(`whatsapp:${PHONE_NUMBER_ID}:15551234567`);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://waba-v2.360dialog.io/health_status");
  });
});

describe("createD360Adapter", () => {
  it("reads config from the environment", () => {
    vi.stubEnv("D360_API_KEY", "env-key");
    vi.stubEnv("D360_WEBHOOK_SECRET", "env-secret");
    expect(createD360Adapter({ logger: createMockLogger() })).toBeInstanceOf(D360Adapter);
  });

  it("asks for D360_API_KEY when it's missing", () => {
    vi.stubEnv("D360_API_KEY", "");
    expect(() => createD360Adapter({ logger: createMockLogger() })).toThrow(/D360_API_KEY/);
  });

  it("asks for D360_WEBHOOK_SECRET when it's missing", () => {
    vi.stubEnv("D360_API_KEY", "env-key");
    vi.stubEnv("D360_WEBHOOK_SECRET", "");
    expect(() => createD360Adapter({ logger: createMockLogger() })).toThrow(/D360_WEBHOOK_SECRET/);
  });
});

describe("registerWebhook", () => {
  it("posts the URL to /v1/configs/webhook", async () => {
    fetchMock.mockResolvedValue(json({ url: "https://bot.example.com/hook" }));

    await registerWebhook({ url: "https://bot.example.com/hook", apiKey: "k" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://waba-v2.360dialog.io/v1/configs/webhook");
    expect(JSON.parse(init.body as string)).toEqual({ url: "https://bot.example.com/hook" });
    expect((init.headers as Record<string, string>)["D360-API-KEY"]).toBe("k");
  });
});

describe("list messages", () => {
  const thread = `whatsapp:${PHONE_NUMBER_ID}:${USER}`;

  async function sent(message: Parameters<D360Adapter["postMessage"]>[1]) {
    fetchMock.mockResolvedValue(json({ messages: [{ id: "wamid.l" }] }));
    const adapter = makeAdapter();
    await adapter.initialize(createMockChatInstance());
    await adapter.postMessage(thread, message);
    return JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
  }

  it("sends a Select as a list", async () => {
    const body = await sent(
      Card({
        title: "Pizza",
        children: [
          CardText("Pick a size"),
          Actions([
            Select({
              id: "size",
              label: "Size",
              options: [
                SelectOption({ label: "Small", value: "s", description: "25 cm" }),
                SelectOption({ label: "Large", value: "l" }),
              ],
            }),
          ]),
        ],
      })
    );
    expect(body.type).toBe("interactive");
    expect(body.interactive).toEqual({
      type: "list",
      header: { type: "text", text: "Pizza" },
      body: { text: "Pick a size" },
      action: {
        button: "Size",
        sections: [
          {
            title: "Size",
            rows: [
              { id: 'chat:{"a":"size","v":"s"}', title: "Small", description: "25 cm" },
              { id: 'chat:{"a":"size","v":"l"}', title: "Large" },
            ],
          },
        ],
      },
    });
  });

  it("sends 4 to 10 buttons as a list", async () => {
    const buttons = ["a", "b", "c", "d"].map((id) => Button({ id, label: id.toUpperCase() }));
    const body = await sent(Card({ children: [CardText("Choose"), Actions(buttons)] }));
    expect(body.interactive.type).toBe("list");
    expect(body.interactive.action.sections[0].rows).toHaveLength(4);
  });

  it("keeps 3 buttons as reply buttons", async () => {
    const buttons = ["a", "b", "c"].map((id) => Button({ id, label: id }));
    const body = await sent(Card({ children: [CardText("Choose"), Actions(buttons)] }));
    expect(body.interactive.type).toBe("button");
  });

  it("leaves more than 10 options to the base adapter", () => {
    const options = Array.from({ length: 11 }, (_, n) =>
      SelectOption({ label: `o${n}`, value: `${n}` })
    );
    expect(
      cardToList(Card({ children: [Actions([Select({ id: "x", label: "X", options })])] }))
    ).toBeNull();
  });

  it("routes a picked row to onAction with the select ID and option value", async () => {
    const adapter = makeAdapter();
    const chat = createMockChatInstance();
    await adapter.initialize(chat);

    await adapter.handleWebhook(
      webhook(
        envelope({
          contacts: [{ profile: { name: "Jane" }, wa_id: USER }],
          messages: [
            {
              from: USER,
              id: "wamid.r",
              timestamp: "1720000000",
              type: "interactive",
              interactive: {
                type: "list_reply",
                list_reply: { id: 'chat:{"a":"size","v":"l"}', title: "Large" },
              },
            },
          ],
        })
      )
    );

    expect(chat.processAction).toHaveBeenCalledOnce();
    const [event] = vi.mocked(chat.processAction).mock.calls[0] ?? [];
    expect(event).toMatchObject({ actionId: "size", value: "l" });
  });
});
