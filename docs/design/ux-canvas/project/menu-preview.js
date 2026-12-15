/* Canvas-only interactions for the menu artboards. */
(() => {
  const player = document.documentElement.dataset.menuRole === 'player';
  const editor = document.documentElement.dataset.menuRole === 'editor';
  const destinations = {
    Activity: 'Activity.dc.html',
    Versions: 'Versions.dc.html',
    Variants: 'Forks.dc.html',
    'Ask for a change': 'AgentChat.dc.html',
  };

  function showMore(panel) {
    const previous = [...panel.children];
    previous.forEach((child) => (child.hidden = true));
    const view = document.createElement('div');
    view.className = 'mf-body canvas-menu-more';
    const entries = [
      ['Controls', 'GameControls.dc.html'],
      ['Saves', 'Saves.dc.html'],
      ['Credits', null],
      ...(!player
        ? [
            ['Ask for a change', 'AgentChat.dc.html'],
            ['Publish and access', 'Versions.dc.html'],
            ['Review', 'Review.dc.html'],
            ['Work', 'TicketChat.dc.html'],
            ['Activity', 'Activity.dc.html'],
            ['Versions', 'Versions.dc.html'],
            ['Settings', 'Settings.dc.html'],
            ['Admin', 'Admin.dc.html'],
            ['Resources', 'Resources.dc.html'],
            ['Catalogue', 'ABCatalogue.dc.html'],
          ]
        : []),
    ];
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'ogm-glass-button ogm-tone-glass ogm-size-md ogm-block';
    back.textContent = 'Back';
    back.addEventListener('click', () => {
      view.remove();
      previous.forEach((child) => (child.hidden = false));
      panel.querySelector('[aria-label="More"]')?.focus();
    });
    view.append(back);
    for (const [label, href] of entries) {
      if (!href) {
        const unavailable = document.createElement('button');
        unavailable.type = 'button';
        unavailable.className = 'ogm-glass-button ogm-tone-glass ogm-size-md ogm-block';
        unavailable.textContent = label;
        unavailable.disabled = true;
        view.append(unavailable);
        continue;
      }
      const link = document.createElement('a');
      link.className = 'ogm-glass-row ogm-glass-menu-item';
      link.href = href;
      link.textContent = label;
      view.append(link);
    }
    panel.append(view);
    back.focus();
  }

  function toggleSound(button) {
    const sound = button.closest('.mf-body')?.querySelector('.mf-sound');
    if (!sound) return;
    const open = !sound.classList.contains('is-on');
    button.setAttribute('aria-expanded', String(open));
    sound.classList.toggle('is-on', open);
    sound.inert = !open;
    sound.innerHTML = open
      ? `<div>${(editor ? ['Volume'] : ['Music', 'Game effects'])
          .map((label) => `<label class="canvas-volume">${label}<input type="range" min="0" max="100" value="70" aria-label="${label}"></label>`)
          .join('')}</div>`
      : '';
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const label = button.getAttribute('aria-label') || button.textContent.trim();
    if (label === 'More') showMore(button.closest('.mf-panel'));
    else if (label === 'Sound') toggleSound(button);
    else if (button.dataset.part === 'restart') location.href = 'PlayView.dc.html';
    else if (destinations[label]) location.href = destinations[label];
  });
})();
