const microphone = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6"/></svg>';

export function dictationControl(id, label) {
 return `<div class="dictation-control">
  <button type="button" class="button quiet" data-dictate="${id}" aria-label="Диктовка: ${label}" aria-pressed="false">${microphone}<span>Диктовать</span></button>
  <span class="dictation-status" role="status"></span>
 </div>`;
}

const errors = {
 'not-allowed': 'Разрешите доступ к микрофону в настройках браузера.',
 'service-not-allowed': 'Браузер заблокировал сервис распознавания речи.',
 'audio-capture': 'Браузер не смог включить микрофон.',
 'no-speech': 'Речь не распознана. Попробуйте ещё раз.',
 'network': 'Сервис распознавания недоступен. Проверьте подключение.',
 'language-not-supported': 'Браузер не поддерживает распознавание русской речи.'
};
const idleLabel = 'Диктовать';
let session = null;
const lastRanges = new WeakMap();

function setStatus(button, message, label = idleLabel) {
 button.setAttribute('aria-pressed', String(label !== idleLabel));
 button.querySelector('span').textContent = label;
 button.nextElementSibling.textContent = message;
}

function finish(active, message = '') {
 if (session !== active) return;
 session = null;
 setStatus(active.button, message);
}

export function cancelDictation(resetField) {
 if (resetField) lastRanges.delete(resetField);
 if (!session) return;
 const active = session;
 finish(active);
 active.recognition.abort();
}

function rangeIn(field, selection = window.getSelection()) {
 if (!selection?.rangeCount) return null;
 const range = selection.getRangeAt(0);
 return field.contains(range.commonAncestorContainer) ? range : null;
}

document.addEventListener('selectionchange', () => {
 const field = document.activeElement;
 if (!field?.isContentEditable) return;
 const range = rangeIn(field);
 if (range) lastRanges.set(field, range.cloneRange());
});

function withSpacing(text, before, after) {
 const needsSpace = (left, right) => left && right && !/[\s(«„“\[{]/u.test(left) && !/[\s.,!?…:;»”\])}]/u.test(right);
 return (needsSpace(before, text[0]) ? ' ' : '') + text + (needsSpace(text.at(-1), after) ? ' ' : '');
}

function adjacentText(field, node, offset, before) {
 const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
 const block = element.closest('p, div, h2, h3, blockquote, li') || field;
 const range = document.createRange();
 range.selectNodeContents(field.contains(block) ? block : field);
 if (before) range.setEnd(node, offset);
 else range.setStart(node, offset);
 const fragment = range.cloneContents();
 for (const br of fragment.querySelectorAll('br, p, div, h2, h3, blockquote, li')) br.replaceWith('\n');
 return before ? fragment.textContent.at(-1) : fragment.textContent[0];
}

function insertText(field, text) {
 if (!field.isContentEditable) {
  const {selectionStart: start, selectionEnd: end, value, maxLength} = field;
  const insertion = withSpacing(text, value[start - 1], value[end]);
  const remaining = maxLength < 0 ? insertion.length : maxLength - value.length + end - start;
  const limited = insertion.slice(0, Math.max(0, remaining)).replace(/[\uD800-\uDBFF]$/u, '');
  if (!limited.trim()) return false;
  field.setRangeText(limited, start, end, 'end');
  field.dispatchEvent(new Event('input', {bubbles:true}));
  return true;
 }

 const selection = window.getSelection();
 const range = rangeIn(field, selection) || endRange(field);
 const insertion = withSpacing(text, adjacentText(field, range.startContainer, range.startOffset, true),
  adjacentText(field, range.endContainer, range.endOffset, false));
 field.focus({preventScroll:true});
 selection.removeAllRanges();
 selection.addRange(range);
 if (document.execCommand('insertText', false, insertion)) return true;

 range.deleteContents();
 const node = document.createTextNode(insertion);
 range.insertNode(node);
 range.setStartAfter(node);
 range.collapse(true);
 selection.removeAllRanges();
 selection.addRange(range);
 field.dispatchEvent(new Event('input', {bubbles:true}));
 return true;
}

function endRange(field) {
 const range = document.createRange();
 range.selectNodeContents(field);
 range.collapse(false);
 return range;
}

function start(button, field) {
 const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
 if (!Recognition) {
  setStatus(button, 'Этот браузер не поддерживает диктовку.');
  return;
 }

 const range = field.isContentEditable && (rangeIn(field)?.cloneRange() || lastRanges.get(field));
 field.focus({preventScroll:true});
 if (field.isContentEditable) {
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range && field.contains(range.commonAncestorContainer) ? range : endRange(field));
 }

 const recognition = new Recognition();
 recognition.lang = 'ru-RU';
 recognition.continuous = true;
 recognition.interimResults = false;
 const active = {recognition, button, field, stopping:false};
 session = active;
 setStatus(button, 'Включаем микрофон…', 'Остановить');

 recognition.onstart = () => {
  if (session === active && !active.stopping) setStatus(button, 'Слушаю…', 'Остановить');
 };
 recognition.onresult = event => {
  if (session !== active) return;
  if (!field.isConnected || field.closest('[hidden], dialog:not([open])')) {
   cancelDictation();
   return;
  }
  const phrases = [];
  for (let index = event.resultIndex; index < event.results.length; index++) {
   const result = event.results[index];
   if (result.isFinal) phrases.push(result[0].transcript.trim());
  }
  const text = phrases.filter(Boolean).join(' ');
  if (text && !insertText(field, text)) {
   cancelDictation();
   setStatus(button, 'Достигнут лимит поля.');
  }
 };
 recognition.onerror = event => finish(active, errors[event.error] || 'Не удалось распознать речь. Попробуйте ещё раз.');
 recognition.onend = () => finish(active);
 try {
  recognition.start();
 } catch {
  finish(active, 'Не удалось включить диктовку. Попробуйте ещё раз.');
 }
}

document.addEventListener('mousedown', event => {
 if (event.target.closest('[data-dictate]')) event.preventDefault();
});

document.addEventListener('click', event => {
 const button = event.target.closest('[data-dictate]');
 if (!button) return;
 if (session?.button === button) {
  if (session.stopping) return;
  session.stopping = true;
  setStatus(button, 'Завершаем распознавание…', 'Остановить');
  session.recognition.stop();
  return;
 }
 cancelDictation();
 const field = document.getElementById(button.dataset.dictate);
 if (field && !field.disabled) start(button, field);
});

document.addEventListener('focusin', event => {
 if (session && event.target !== session.field && event.target !== session.button) cancelDictation();
});
document.addEventListener('keydown', event => {
 if (event.key === 'Escape') cancelDictation();
});
document.addEventListener('visibilitychange', () => {
 if (document.hidden) cancelDictation();
});
window.addEventListener('pagehide', () => cancelDictation());
