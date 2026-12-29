/** Власне вікно підтвердження замість confirm() браузера. */
export function askConfirm(title: string, action = 'Видалити'): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'org-dialog';
    const form = document.createElement('form');
    form.method = 'dialog';
    form.style.padding = '24px';
    const h = document.createElement('h2');
    h.textContent = title;
    h.style.margin = '0 0 16px';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px';
    for (const [text, value] of [['Скасувати', ''], [action, 'ok']]) {
      const b = document.createElement('button');
      b.value = value;
      b.textContent = text;
      b.style.cssText = `padding:8px 16px;border-radius:8px;cursor:pointer;border:1px solid hsl(var(--border));background:${value ? 'hsl(var(--danger-solid))' : 'transparent'};color:${value ? '#fff' : 'inherit'}`;
      row.append(b);
    }
    form.append(h, row);
    dialog.append(form);
    dialog.addEventListener('close', () => { resolve(dialog.returnValue === 'ok'); dialog.remove(); });
    document.body.append(dialog);
    dialog.showModal();
  });
}
