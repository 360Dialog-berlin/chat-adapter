import { createD360Adapter, WindowClosedError } from "@360dialog/chat-adapter";
import { createRedisState } from "@chat-adapter/state-redis";
import { Actions, Button, Card, Chat, CardText } from "chat";

export const bot = new Chat({
  userName: "360dialog-example",
  adapters: {
    whatsapp: createD360Adapter({
      onStatus: (status) => {
        if (status.status === "failed") {
          console.warn("Message failed", status.messageId, status.errors);
        }
      },
    }),
  },
  state: createRedisState(),
});

const whatsapp = bot.getAdapter("whatsapp");

// WhatsApp chats are DMs, so the first message of a chat counts as a mention.
bot.onNewMention(async (thread, message) => {
  await thread.subscribe();
  await reply(thread, message.text);
});

bot.onSubscribedMessage(async (thread, message) => {
  await reply(thread, message.text);
});

bot.onAction("ping", async (event) => {
  await event.thread?.post("pong");
});

type Thread = Parameters<Parameters<typeof bot.onNewMention>[0]>[0];

async function reply(thread: Thread, text: string): Promise<void> {
  const command = text.trim().toLowerCase();
  try {
    if (command === "/template") {
      // Templates are the only messages allowed outside the 24-hour window.
      await whatsapp.sendTemplate(thread.id, {
        name: process.env.D360_TEMPLATE_NAME ?? "hello_world",
        language: process.env.D360_TEMPLATE_LANGUAGE ?? "en_US",
      });
      return;
    }
    if (command === "/buttons") {
      await thread.post(
        Card({
          children: [
            CardText("Reply buttons from Chat SDK cards:"),
            Actions([Button({ id: "ping", label: "Ping" })]),
          ],
        })
      );
      return;
    }
    await thread.post(`You said: ${text}`);
  } catch (error) {
    if (error instanceof WindowClosedError) {
      await whatsapp.sendTemplate(thread.id, {
        name: process.env.D360_TEMPLATE_NAME ?? "hello_world",
        language: process.env.D360_TEMPLATE_LANGUAGE ?? "en_US",
      });
      return;
    }
    throw error;
  }
}
