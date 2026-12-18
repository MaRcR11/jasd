// Applies the last used theme before the first paint, so the window never starts in
// the default colours and then switches (themes.js keeps this entry up to date).
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('jasd.theme') || 'null');
    if (!saved || !saved.name) return;
    var root = document.documentElement;
    root.dataset.theme = saved.name;
    Object.keys(saved.props || {}).forEach(function (k) {
      root.style.setProperty(k, saved.props[k]);
    });
  } catch (e) {
    // keep the default theme
  }
})();
