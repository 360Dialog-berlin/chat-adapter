# @360dialog/chat-adapter

[![npm version](https://img.shields.io/npm/v/@360dialog/chat-adapter)](https://www.npmjs.com/package/@360dialog/chat-adapter)
[![npm downloads](https://img.shields.io/npm/dm/@360dialog/chat-adapter)](https://www.npmjs.com/package/@360dialog/chat-adapter)

WhatsApp adapter for [Chat SDK](https://chat-sdk.dev) that uses the [360Dialog Messaging API](https://docs.360dialog.com/docs/messaging-api).

It extends Vercel's [`@chat-adapter/whatsapp`](https://www.npmjs.com/package/@chat-adapter/whatsapp), so message parsing, cards, media and templates work the same way. The differences:

- Requests go to `https://waba-v2.360dialog.io` with your channel API key in `D360-API-KEY`. You don't need a Meta app, access token or app secret.
- Webhooks are verified with the `x-360dialog-signature` header. A missing or wrong signature gets 401.
- Delivery reports (sent, delivered, read, failed) reach your code through `onStatus`.
- A free-form message outside the 24-hour customer service window throws `WindowClosedError`, so you can send a template instead.
- Cards with a select, or with 4 to 10 buttons, are sent as WhatsApp list messages.

## Install

```sh
npm install @360dialog/chat-adapter chat @chat-adapter/state-redis
```

If npm fails with `Cannot read properties of null (reading 'edgesOut')`, that's an npm bug in resolving `chat`'s optional peers. Run `npm install --legacy-peer-deps`, or use pnpm.

## Quick start

```ts title="lib/bot.ts"
import { Chat } from "chat";
import { createD360Adapter } from "@360dialog/chat-adapter";
import { createRedisState } from "@chat-adapter/state-redis";

export const bot = new Chat({
  userName: "my-bot",
  adapters: { whatsapp: createD360Adapter() },
  state: createRedisState(),
});

// WhatsApp chats are DMs, so the first message of a chat counts as a mention.
bot.onNewMention(async (thread, message) => {
  await thread.subscribe();
  await thread.post(`You said: ${message.text}`);
});

bot.onSubscribedMessage(async (thread, message) => {
  await thread.post(`You said: ${message.text}`);
});
```

```ts title="app/api/webhooks/whatsapp/route.ts"
import { after } from "next/server";
import { bot } from "@/lib/bot";

export async function POST(request: Request) {
  return bot.webhooks.whatsapp(request, { waitUntil: (task) => after(() => task) });
}
```

Deploy it, then point your number's webhook at the route:

```ts
import { registerWebhook } from "@360dialog/chat-adapter";

await registerWebhook({ url: "https://your-app.vercel.app/api/webhooks/whatsapp" });
```

This replaces the number's current webhook. You can also set it in the 360Dialog Hub.

[`examples/nextjs`](examples/nextjs) is a complete bot for Vercel that echoes messages, sends reply buttons with `/buttons` and a template with `/template`.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `D360_API_KEY` | Yes | Channel API key from the [360Dialog Hub](https://docs.360dialog.com/docs/hub/api-key) |
| `D360_WEBHOOK_SECRET` | Yes, unless signatures are off | Platform secret from the 360Dialog Hub |
| `D360_VERIFY_SIGNATURES` | No | Set to `false` only for local testing: Anyone who knows the URL can then post fake messages |
| `D360_PHONE_NUMBER_ID` | No | Meta phone number ID. Learned from the first webhook, or from `GET /health_status` when needed earlier |
| `D360_API_URL` | No | Defaults to `https://waba-v2.360dialog.io` |
| `D360_BOT_USERNAME` | No | Defaults to `whatsapp-bot` |

## Configuration

Options passed to `createD360Adapter` override the environment variables.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `apiKey` | `string \| () => string \| Promise<string>` | `D360_API_KEY` | Channel API key |
| `webhookSecret` | `string \| () => string \| Promise<string>` | `D360_WEBHOOK_SECRET` | Platform secret used to check `x-360dialog-signature` |
| `verifySignatures` | `boolean` | `true` | Set to `false` only for local testing |
| `phoneNumberId` | `string` | `D360_PHONE_NUMBER_ID` | Meta phone number ID |
| `apiUrl` | `string` | `https://waba-v2.360dialog.io` | Messaging API base URL |
| `userName` | `string` | `whatsapp-bot` | Bot user name |
| `onStatus` | `(status) => void \| Promise<void>` | | Called with every delivery report |
| `logger` | `Logger` | | A Chat SDK logger |

`apiKey` and `webhookSecret` also take a function that returns the value, called on every request, so you can rotate them or load them from a secret store:

```ts
createD360Adapter({
  apiKey: async () => secrets.get("360dialog-api-key"),
});
```

## Platform setup

1. Sign up in the [360Dialog Hub](https://hub.360dialog.com) and connect a WhatsApp number.
2. [Create an API key](https://docs.360dialog.com/docs/hub/api-key) for the number and set it as `D360_API_KEY`.
3. Copy the number's platform secret from the Hub and set it as `D360_WEBHOOK_SECRET`.
4. Deploy your bot, then point the number's webhook at your route with `registerWebhook` or in the Hub.
5. Send a message to the number from WhatsApp.

## Features

### Sending

| Message | How |
| --- | --- |
| Text and markdown | `thread.post("text")`, `thread.post({ markdown })`. Long text is split at WhatsApp's 4096 character limit |
| Media | `thread.post({ markdown, files: [...] })`. Files are uploaded to `/media` first |
| Reply buttons | A `Card` with up to 3 `Button`s. Taps arrive as `onAction` |
| Lists | A `Card` whose actions are one `Select` or `RadioSelect` (up to 10 options), or 4 to 10 `Button`s, becomes a list message. A picked row arrives as `onAction` with the select's or button's ID and the option's value |
| Templates | `bot.getAdapter("whatsapp").sendTemplate(thread.id, { name, language, components })` |
| Reactions | `thread.addReaction(...)` |
| Read receipts and typing | `adapter.markAsRead(...)`, `thread.startTyping()` |

WhatsApp can't edit or delete sent messages, and the API has no message history. `editMessage` and `deleteMessage` throw, `fetchMessages` returns nothing, and `stream` sends the full text once it's done.

### The 24-hour window

You can send free-form messages only within 24 hours of the user's last message. After that, only [templates](https://docs.360dialog.com/docs/resources/templates) work.

```ts
import { WindowClosedError } from "@360dialog/chat-adapter";

try {
  await thread.post("Following up");
} catch (error) {
  if (!(error instanceof WindowClosedError)) throw error;
  await bot.getAdapter("whatsapp").sendTemplate(thread.id, { name: "follow_up", language: "en" });
}
```

Meta sometimes accepts the message and reports the failure later in a delivery report. The adapter logs a warning for those, and `onStatus` gets them with `windowClosed: true`.

### Delivery reports

```ts
createD360Adapter({
  onStatus: async ({ messageId, status, threadId, errors, windowClosed }) => {
    // status is "sent", "delivered", "read" or "failed"
  },
});
```

When the webhook route passes `waitUntil`, `onStatus` runs in the background. Otherwise the webhook waits for it. An error in `onStatus` is logged and doesn't fail the webhook.

### Receiving

Text, media (image, video, audio, document, sticker), locations, contacts, reactions, button and list replies are turned into Chat SDK messages and events. Media is downloaded through 360Dialog when you call `attachment.fetchData()`. The API key is only sent to the 360Dialog host.

Users who hide their phone number behind a WhatsApp username are addressed by their Business-Scoped User ID, as in `@chat-adapter/whatsapp`.

## License

MIT
