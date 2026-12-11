type Args = Record<string, unknown>;
const identifier = /^[A-Za-z_]\w*$/;
const reserved = new Set(["__proto__", "prototype", "constructor"]);

export function tokenizeCommand(line: string): string[] {
  const out: string[] = [];
  let token = "",
    quote = "",
    escaped = false,
    active = false;
  for (const ch of line) {
    if (escaped) {
      token += ch;
      escaped = false;
      active = true;
      continue;
    }
    if (quote) {
      if (ch === "\\" && quote === '"') {
        escaped = true;
        continue;
      }
      if (ch === quote) {
        quote = "";
        continue;
      }
      token += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      active = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (active) {
        out.push(token);
        token = "";
        active = false;
      }
      continue;
    }
    token += ch;
    active = true;
  }
  if (quote || escaped) throw new Error("AUTHOR_UNTERMINATED_QUOTE");
  if (active) out.push(token);
  return out;
}
function parseScalar(text: string): unknown {
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null") return null;
  if (/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return Number(text);
  if (
    (text.startsWith("[") && text.endsWith("]")) ||
    (text.startsWith("{") && text.endsWith("}"))
  ) {
    try {
      return JSON.parse(text);
    } catch {
      /* Keep a literal string; tool schema decides. */
    }
  }
  return text;
}
function assignArgument(args: Args, key: string, value: unknown) {
  const parts = key.split(".");
  if (parts.some((p) => !identifier.test(p) || reserved.has(p)))
    throw new Error("AUTHOR_ARG_KEY: " + key);
  let target = args;
  for (const part of parts.slice(0, -1)) {
    if (target[part] === undefined) target[part] = Object.create(null);
    if (!target[part] || typeof target[part] !== "object" || Array.isArray(target[part]))
      throw new Error("AUTHOR_ARG_CONFLICT: " + key);
    target = target[part] as Args;
  }
  const last = parts.at(-1)!;
  if (Object.hasOwn(target, last)) throw new Error("AUTHOR_ARG_DUPLICATE: " + key);
  target[last] = value;
}

const scene = ["expectedScene", "expectedTimelineFingerprint"];
const nodeEdit = [...scene, "node", "expectedNeighbor"];
const literalFields: Readonly<Record<string, readonly string[] | undefined>> = {
  "live.trigger.member_delete": ["name"],
  "live.trigger.hint_set": ["text"],
  "live.trigger.grammar_set": ["text"],
  "live.trigger.localized_text_set": ["text"],
  "live.trigger.custom_script_set": ["code"],
  "live.cutscene.rename": [...scene, "from", "to"],
  "live.cutscene.node_add": scene,
  "live.cutscene.animation_layer_add": [...scene, "actor", "layerName"],
  "live.cutscene.property_layer_add": [...scene, "actor", "property"],
  "live.cutscene.curve_open": [...scene, "actor", "layer"],
  "live.cutscene.actor_flag": [...scene, "node"],
  "live.cutscene.node_remove": nodeEdit,
  "live.cutscene.node_rotate": nodeEdit,
  "live.cutscene.node_move": nodeEdit,
  "live.cutscene.node_height_offset": nodeEdit,
  "live.cutscene.model_add": [...scene, "model"],
  "live.cutscene.sound_add": [...scene, "sound"],
  "live.cutscene.create": ["expectedSceneTreeFingerprint"],
  "live.cutscene.preview": ["expectedScene", "scene"],
  "live.cutscene.export": scene,
  "live.text.style_create": ["id", "template"],
};

const liveIdentifiers = new Set([
  "windowId",
  "objectKey",
  "gameLinkName",
  "regionName",
  "catalogHash",
  "expectedId",
  "expectedDetailHash",
  "member.expectedDetailHash",
  "member.name",
  "expectedTreeHash",
  "expectedDeclarationHash",
  "expectedStateHash",
  "expectedHintHash",
  "expectedGrammarHash",
  "expectedParameterHash",
  "expectedFingerprint",
  "patch.expectedFingerprint",
  "expectedSceneHash",
  "expectedSha256",
]);

function parseArgumentValue(tool: string, key: string, value: string): unknown {
  if (tool.startsWith("live.") && (liveIdentifiers.has(key) || literalFields[tool]?.includes(key)))
    return value;
  if (value.startsWith("@")) {
    if (tool.startsWith("live.refresh.") && key === "sessionId") {
      if (!/^@s[1-9]\d{0,3}\.sessionId$/.test(value))
        throw Error("AUTHOR_REFRESH_SESSION_REFERENCE_INVALID: " + value);
      return { $from: value.slice(1) };
    }
    if ((tool === "live.undo" || tool === "live.redo") && key === "historyId") {
      if (!/^@s[1-9]\d{0,3}\.historyId$/.test(value))
        throw Error("AUTHOR_LIVE_HISTORY_REFERENCE_INVALID: " + value);
      return { $from: value.slice(1) };
    }
  }
  return parseScalar(value);
}

export function parseCommandArguments(tokens: string[], tool: string): Args {
  const args: Args = Object.create(null);
  for (const token of tokens) {
    const at = token.indexOf("=");
    if (at < 1) throw new Error("AUTHOR_EXPECT_KEY_VALUE: " + token);
    const key = token.slice(0, at);
    const value = token.slice(at + 1);
    const literalValue =
      key === "stringValue" &&
      (tool === "live.trigger.bind" || tool === "live.trigger.declaration_set");
    if (literalValue) assignArgument(args, "value", value);
    else assignArgument(args, key, parseArgumentValue(tool, key, value));
  }
  return args;
}
