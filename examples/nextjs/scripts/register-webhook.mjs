// Sets the number's webhook to this deployment, replacing the current one
// Usage: npm run register-webhook -- https://your-app.vercel.app
import { registerWebhook } from "@360dialog/chat-adapter";

const base = process.argv[2];
if (!base) {
  console.error("Usage: npm run register-webhook -- https://your-app.vercel.app");
  process.exit(1);
}
const url = new URL("/api/webhooks/whatsapp", base).toString();
await registerWebhook({ url });
console.log(`360Dialog will now send this number's webhooks to ${url}`);
