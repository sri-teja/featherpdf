// Copy buttons: copy the text of the element named in data-copy.
for (const b of document.querySelectorAll('[data-copy]')) {
  b.addEventListener('click', async () => {
    const text = document.getElementById(b.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = 'Copied';
    } catch {
      b.textContent = 'Press ⌘C';
      getSelection().selectAllChildren(document.getElementById(b.dataset.copy));
    }
    setTimeout(() => (b.textContent = 'Copy'), 1500);
  });
}
