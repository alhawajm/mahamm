// Fixed script: no user content, identifiers, or credentials are interpolated.
export const themeBootstrap = `(function(){var r=document.documentElement;var p=r.dataset.themePreference;var d=p==='DARK'||(p==='SYSTEM'&&window.matchMedia('(prefers-color-scheme: dark)').matches);r.dataset.theme=d?'dark':'light';r.style.colorScheme=r.dataset.theme;})();`;
