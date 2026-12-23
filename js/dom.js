// Text only ever goes in as text, never as HTML, because names and titles can
// come from a link somebody else made.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'value' || key === 'checked') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const uid = (() => {
  let n = 0;
  return () => `f${++n}`;
})();

/** A label above an input, with room for a hint and for an error message. */
export function field(label, input, hint) {
  const id = uid();
  input.id = id;
  const note = h('p', { class: 'note', id: `${id}-note` }, hint ?? '');
  input.setAttribute('aria-describedby', note.id);
  const el = h('div', { class: 'field' }, h('label', { for: id }, label), input, note);
  return {
    el,
    input,
    say(text = hint ?? '', wrong = false) {
      note.textContent = text;
      el.classList.toggle('wrong', wrong);
      if (wrong) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  };
}

let hideToast;
export function toast(text, action) {
  const box = document.getElementById('toast');
  clearTimeout(hideToast);
  const button = action && h('button', { type: 'button', onclick: () => { box.replaceChildren(); action.run(); } }, action.label);
  box.replaceChildren(h('div', { class: 'toast' }, h('span', {}, text), button));
  hideToast = setTimeout(() => box.replaceChildren(), action ? 9000 : 4000);
}
