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

const stars = document.querySelector('.stars');
if (stars) {
  fetch('https://api.github.com/repos/sri-teja/featherpdf', { credentials: 'omit' })
    .then(response => response.ok ? response.json() : null)
    .then(repo => {
      if (!Number.isInteger(repo?.stargazers_count)) return;
      const count = repo.stargazers_count.toLocaleString();
      stars.textContent = '★ ' + count;
      stars.parentElement.setAttribute('aria-label', 'GitHub, ' + count + ' stars');
    })
    .catch(() => {}); // Keep the repository link usable offline.
}
