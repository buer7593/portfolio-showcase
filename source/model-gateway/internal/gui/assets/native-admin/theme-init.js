(() => {
  try {
    const stored = localStorage.getItem('magpie.web.theme');
    const theme = stored === 'light' || stored === 'dark' ? stored : 'dark';
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f3f5f8' : '#0b1220');
  } catch {
    document.documentElement.dataset.theme = 'dark';
  }
})();
