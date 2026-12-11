// Every symbol the terminal draws, in three sets: Unicode (the default), Nerd
// Font (OMAWHATSAPP_GLYPHS=nerd) and plain ASCII (OMAWHATSAPP_ASCII=1).
// Meaning never rides on a glyph alone: words go with them.

export interface Glyphs {
  rule: string
  divider: string
  capLeft: string
  capRight: string
  gutter: string
  cursor: string
  checked: string
  unchecked: string
  bar: string
  pinned: string
  muted: string
  mention: string
  search: string
  account: string
  back: string
  forwarded: string
  star: string
  quote: string
  ticks: Record<string, string>
  kinds: Record<string, string>
  pollOn: string
  pollOff: string
  meterOn: string
  meterOff: string
  waveform: string[]
  play: string
  record: string
  spinner: string[]
  typing: string[]
  ellipsis: string
  /** Between items of a line: " · ". */
  dot: string
  /** The scrollbar's thumb. */
  thumb: string
  up: string
  down: string
  /** A voice note nobody has played yet. */
  unheard: string
  /** A bubble's tail, on the last bubble of a run: incoming, outgoing. */
  tailIn: string
  tailOut: string
  times: string
  /** A toast's tone: news, a caution, an error. */
  noteInfo: string
  noteWarn: string
  noteError: string
  attach: string
  boxRule: string
  underline: string
  location: string
  contact: string
  document: string
  arrow: string
  /** The composer's send button. */
  send: string
  /** A dialog's close button. */
  close: string
  /** The list's menu: every command. */
  menu: string
  /** A playing voice note's stop. */
  stop: string
  /** The header's actions button where words don't fit. */
  more: string
  /** A bubble's rounded corners, as quadrant blocks in its colour: top left, top right, bottom left, bottom right. */
  capTopLeft: string
  capTopRight: string
  capBottomLeft: string
  capBottomRight: string
  /** A bottom sheet's handle, centred on its top edge. */
  grabber: string
  /** Chrome icons: one cell each in the Unicode and Nerd sets, a few letters in ASCII. */
  newChat: string
  settings: string
  /** Hides the chat list. */
  hide: string
  /** The header's menu. */
  kebab: string
  /** The chat's media. */
  media: string
  /** The composer's emoji button. */
  emoji: string
  /** The composer's voice button, while there is nothing to send. */
  mic: string
  /** A switch's track and knob, on and off: drawn inside a capsule's caps. */
  switchOn: string
  switchOff: string
  radioOn: string
  radioOff: string
  /** Steps back and forward: a viewer's previous and next, a scrolled row's ends. */
  prev: string
  next: string
  zoomIn: string
  zoomOut: string
  save: string
  download: string
  /** A picture not drawn yet, or a place an image can't be drawn. */
  imageTile: string
}

const unicode: Glyphs = {
  rule: "─", divider: "│", capLeft: "▐", capRight: "▌", gutter: "▎", cursor: "▸", checked: "▣", unchecked: "□", bar: "▌",
  pinned: "⚲", muted: "⊘", mention: "@", search: "⌕", account: "▾", back: "‹", forwarded: "⤷", star: "★", quote: "▎",
  ticks: { pending: "◷", sent: "✓", delivered: "✓✓", read: "✓✓", played: "✓✓•", error: "!" },
  kinds: { photo: "◫", video: "►", gif: "◫", sticker: "◈", voice: "♪", document: "▤", location: "⌖", contact: "◎", poll: "≡" },
  pollOn: "●", pollOff: "○", meterOn: "█", meterOff: "─", waveform: ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"], play: "►", record: "●",
  spinner: ["◜", "◝", "◞", "◟"], typing: ["•∙∙", "∙•∙", "∙∙•"], ellipsis: "…", dot: " · ", thumb: "▕", up: "↑", down: "↓", unheard: "•", tailIn: "▗", tailOut: "▖", times: "×", noteInfo: "●", noteWarn: "▲", noteError: "✕", attach: "+",
  boxRule: "━", underline: "━", location: "⌖", contact: "◎", document: "▤", arrow: "›",
  send: "➤", close: "×", menu: "≡", stop: "■", more: "⋯",
  capTopLeft: "▗", capTopRight: "▖", capBottomLeft: "▝", capBottomRight: "▘", grabber: "──",
  newChat: "✎", settings: "⛭", hide: "«", kebab: "⋮", media: "▤", emoji: "☻", mic: "●",
  switchOn: "●━", switchOff: "━○", radioOn: "●", radioOff: "○", prev: "‹", next: "›",
  zoomIn: "⊕", zoomOut: "⊖", save: "⤓", download: "↓", imageTile: "▦",
}

const nerd: Glyphs = {
  ...unicode,
  pinned: "󰐃", muted: "󰖁", search: "", forwarded: "󰒊", star: "󰓎",
  ticks: { pending: "󰅐", sent: "󰄬", delivered: "󰄭", read: "󰄭", played: "󰄭•", error: "󰀦" },
  kinds: { photo: "󰄀", video: "󰕧", gif: "󰵸", sticker: "󰞅", voice: "󰍬", document: "󰈙", location: "󰍎", contact: "󰀄", poll: "󰐫" },
  location: "󰍎", contact: "󰀄", document: "󰈙",
  newChat: "󰏫", settings: "󰒓", kebab: "󰇙", media: "󰉏", emoji: "󰞅", mic: "󰍬",
  zoomIn: "󰛭", zoomOut: "󰛬", save: "󰆓", download: "󰇚", imageTile: "󰋩",
}

const ascii: Glyphs = {
  rule: "-", divider: "|", capLeft: "[", capRight: "]", gutter: "|", cursor: ">", checked: "[x]", unchecked: "[ ]", bar: "|",
  pinned: "^", muted: "~", mention: "@", search: "/", account: "v", back: "<", forwarded: "->", star: "*", quote: "|",
  ticks: { pending: "..", sent: "v", delivered: "vv", read: "vv", played: "vv.", error: "!" },
  kinds: { photo: "[img]", video: "[vid]", gif: "[gif]", sticker: "[stk]", voice: "[mic]", document: "[doc]", location: "[map]", contact: "[card]", poll: "[poll]" },
  pollOn: "(*)", pollOff: "( )", meterOn: "#", meterOff: ".", waveform: [".", ".", ":", ":", "|", "|", "#", "#"], play: ">", record: "*",
  spinner: ["|", "/", "-", "\\"], typing: ["o..", ".o.", "..o"], ellipsis: "...", dot: " - ", thumb: "|", up: "^", down: "v", unheard: "*", tailIn: "", tailOut: "", times: "x", noteInfo: "*", noteWarn: "!", noteError: "x", attach: "+",
  boxRule: "=", underline: "=", location: "[map]", contact: "[card]", document: "[doc]", arrow: ">",
  send: ">", close: "x", menu: "=", stop: "#", more: "...",
  capTopLeft: "[", capTopRight: "]", capBottomLeft: "[", capBottomRight: "]", grabber: "--",
  newChat: "+", settings: "*", hide: "<<", kebab: ":", media: "#", emoji: ":)", mic: "o",
  switchOn: "[on]", switchOff: "[off]", radioOn: "(*)", radioOff: "( )", prev: "<", next: ">",
  zoomIn: "+", zoomOut: "-", save: "s", download: "v", imageTile: "[img]",
}

// Without colour (or with only sixteen) a meter's empty part can't be told from its full part by
// shade alone: it is a lighter texture there.
const plainUnicode: Glyphs = { ...unicode, meterOff: "░" }
const plainNerd: Glyphs = { ...nerd, meterOff: "░" }

export function glyphsFor(set: "unicode" | "nerd" | "ascii", colors = "truecolor") {
  const plain = colors === "none" || colors === "16"
  return set === "ascii" ? ascii : set === "nerd" ? (plain ? plainNerd : nerd) : plain ? plainUnicode : unicode
}
