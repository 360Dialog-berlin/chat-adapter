import { encodeCallbackData, findCardActions, truncateWithEllipsis } from "@chat-adapter/shared";
import type {
  ActionsElement,
  ButtonElement,
  CardChild,
  CardElement,
  RadioSelectElement,
  SelectElement,
} from "chat";

// @chat-adapter/whatsapp can't send list messages. A card is sent as a list
// when its actions are one Select/RadioSelect (1-10 options) or 4-10 Buttons.
// Row IDs use the same callback encoding as reply buttons, so the base
// adapter's list_reply handling turns a picked row into onAction.

const MAX_ROWS = 10;
const MAX_ROW_ID = 200;
const MAX_ROW_TITLE = 24;
const MAX_ROW_DESCRIPTION = 72;
const MAX_LIST_BUTTON = 20;
const MAX_SECTION_TITLE = 24;
const MAX_HEADER = 60;
const MAX_BODY = 1024;
const MIN_BUTTONS_FOR_LIST = 4;

export interface WhatsAppListMessage {
  type: "list";
  header?: { type: "text"; text: string };
  body: { text: string };
  action: {
    button: string;
    sections: Array<{
      title: string;
      rows: Array<{ id: string; title: string; description?: string }>;
    }>;
  };
}

interface Row {
  id: string;
  title: string;
  description?: string;
}

function childText(child: CardChild): string | null {
  switch (child.type) {
    case "text":
      return child.content;
    case "fields":
      return child.children.map((f) => `${f.label}: ${f.value}`).join("\n");
    case "section":
      return child.children.map(childText).filter(Boolean).join("\n");
    default:
      return null;
  }
}

function bodyText(card: CardElement): string {
  const parts = [card.subtitle, ...card.children.map(childText)].filter(
    (p): p is string => !!p
  );
  return parts.join("\n");
}

function rowsFromSelect(select: SelectElement | RadioSelectElement): Row[] {
  return select.options.map((option) => ({
    id: encodeCallbackData(select.id, option.value),
    title: truncateWithEllipsis(option.label, MAX_ROW_TITLE),
    description: option.description
      ? truncateWithEllipsis(option.description, MAX_ROW_DESCRIPTION)
      : undefined,
  }));
}

function rowsFromButtons(buttons: ButtonElement[]): Row[] {
  return buttons.map((button) => ({
    id: encodeCallbackData(button.id, button.value),
    title: truncateWithEllipsis(button.label, MAX_ROW_TITLE),
  }));
}

function listSource(
  actions: ActionsElement
): { label: string; rows: Row[] } | null {
  const children = actions.children;
  const [first] = children;
  if (
    children.length === 1 &&
    first &&
    (first.type === "select" || first.type === "radio_select")
  ) {
    return { label: first.label, rows: rowsFromSelect(first) };
  }
  const buttons = children.filter(
    (c): c is ButtonElement => c.type === "button" && !c.disabled
  );
  if (buttons.length === children.length && buttons.length >= MIN_BUTTONS_FOR_LIST) {
    return { label: "Options", rows: rowsFromButtons(buttons) };
  }
  return null;
}

/** The list message for `card`, or `null` when it isn't a list */
export function cardToList(card: CardElement): WhatsAppListMessage | null {
  const actions = findCardActions(card.children);
  const source = actions ? listSource(actions) : null;
  if (!source) {
    return null;
  }
  const { label, rows } = source;
  if (rows.length === 0 || rows.length > MAX_ROWS) {
    return null;
  }
  // Long values don't fit WhatsApp's row ID; leave the card to the base adapter.
  if (rows.some((row) => row.id.length > MAX_ROW_ID)) {
    return null;
  }
  const text = bodyText(card) || "Please choose an option";
  return {
    type: "list",
    ...(card.title
      ? { header: { type: "text", text: truncateWithEllipsis(card.title, MAX_HEADER) } }
      : {}),
    body: { text: truncateWithEllipsis(text, MAX_BODY) },
    action: {
      button: truncateWithEllipsis(label || "Options", MAX_LIST_BUTTON),
      sections: [
        {
          title: truncateWithEllipsis(label || "Options", MAX_SECTION_TITLE),
          rows: rows.map((row) => (row.description ? row : { id: row.id, title: row.title })),
        },
      ],
    },
  };
}
