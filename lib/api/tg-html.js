"use strict";
const TAG = /<(\/?)(b|strong|i|em|u|ins|s|strike|del|code|pre|blockquote|tg-spoiler|a)((?:\s+href="[^"<>]*")?)>/gi;

/** True when `text` contains only balanced tags that Telegram's HTML mode accepts. */
function isTgHtml(text) {
  const stack = [];
  const rest = String(text).replace(TAG, (_, close, tag) => {
    if (!close) stack.push(tag.toLowerCase());
    else if (stack.pop() !== tag.toLowerCase()) stack.push("!");
    return "";
  });
  return !stack.length && !/[<>]/.test(rest) && !/&(?!(?:amp|lt|gt|quot|#\d+);)/.test(rest);
}

module.exports = { isTgHtml };
