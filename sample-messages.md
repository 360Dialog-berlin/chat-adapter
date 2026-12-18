# Sample webhook payloads

360Dialog forwards Meta's WhatsApp Cloud API webhooks unchanged and signs each request with the `x-360dialog-signature` header. The shapes match the [360Dialog webhook reference](https://docs.360dialog.com/docs/messaging/webhook/webhook-reference). IDs and phone numbers are placeholders.

## Text message

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "contacts": [{ "profile": { "name": "Jane" }, "wa_id": "15551234567" }],
            "messages": [
              {
                "from": "15551234567",
                "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgASGBQzQUY3RjA2QTM0QjQ2RDlFRTBGQQA=",
                "timestamp": "1764836400",
                "type": "text",
                "text": { "body": "Hi" }
              }
            ]
          }
        }
      ]
    }
  ]
}
```

## Image

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "contacts": [{ "profile": { "name": "Jane" }, "wa_id": "15551234567" }],
            "messages": [
              {
                "from": "15551234567",
                "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgASGBQzQUI1QzE3RDYxMjVBNkY4QjA5MQA=",
                "timestamp": "1764836460",
                "type": "image",
                "image": {
                  "id": "1288937372293424",
                  "mime_type": "image/jpeg",
                  "sha256": "Pl3m0dQzS4pCcV5kL2b4q8sJt1u8wVxYzA6bC9dE0fG=",
                  "caption": "My receipt"
                }
              }
            ]
          }
        }
      ]
    }
  ]
}
```

## Reply button tap

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "contacts": [{ "profile": { "name": "Jane" }, "wa_id": "15551234567" }],
            "messages": [
              {
                "context": {
                  "from": "15550783881",
                  "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI2RjQ0QTlEN0Y1QjNBMEJDMzMA"
                },
                "from": "15551234567",
                "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgASGBQzQTlGMEQ0RTJCNzA4QzE1RDY2NAA=",
                "timestamp": "1764836520",
                "type": "interactive",
                "interactive": {
                  "type": "button_reply",
                  "button_reply": { "id": "chat:{\"a\":\"confirm\"}", "title": "Confirm" }
                }
              }
            ]
          }
        }
      ]
    }
  ]
}
```

## List row pick

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "contacts": [{ "profile": { "name": "Jane" }, "wa_id": "15551234567" }],
            "messages": [
              {
                "context": {
                  "from": "15550783881",
                  "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBJBNTlDMEU2RDI0RjE4OEI3OUEA"
                },
                "from": "15551234567",
                "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgASGBQzQjE4RTJGNjBDOTdBNDREMzE1NgA=",
                "timestamp": "1764836580",
                "type": "interactive",
                "interactive": {
                  "type": "list_reply",
                  "list_reply": { "id": "chat:{\"a\":\"size\",\"v\":\"l\"}", "title": "Large" }
                }
              }
            ]
          }
        }
      ]
    }
  ]
}
```

## Reaction

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "contacts": [{ "profile": { "name": "Jane" }, "wa_id": "15551234567" }],
            "messages": [
              {
                "from": "15551234567",
                "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgASGBQzQzdEMEE1RjE5QjI4RTZBNDAzOQA=",
                "timestamp": "1764836610",
                "type": "reaction",
                "reaction": {
                  "message_id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI2RjQ0QTlEN0Y1QjNBMEJDMzMA",
                  "emoji": "\ud83d\udc4d"
                }
              }
            ]
          }
        }
      ]
    }
  ]
}
```

## Delivery report

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "statuses": [
              {
                "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI2RjQ0QTlEN0Y1QjNBMEJDMzMA",
                "status": "delivered",
                "timestamp": "1764836640",
                "recipient_id": "15551234567"
              }
            ]
          }
        }
      ]
    }
  ]
}
```

## Failed delivery outside the 24-hour window

The adapter reports this to `onStatus` with `windowClosed: true`.

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "102290129340398",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "15550783881",
              "phone_number_id": "106540352242922"
            },
            "statuses": [
              {
                "id": "wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI5QzRCMkUwRjhEMTdBNjVCNDIA",
                "status": "failed",
                "timestamp": "1764836700",
                "recipient_id": "15551234567",
                "errors": [
                  {
                    "code": 131047,
                    "title": "Re-engagement message",
                    "message": "Re-engagement message",
                    "error_data": {
                      "details": "Message failed to send because more than 24 hours have passed since the customer last replied to this number."
                    }
                  }
                ]
              }
            ]
          }
        }
      ]
    }
  ]
}
```
