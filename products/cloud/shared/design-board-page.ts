/**
 * What a design board adds to a project page it shows. The page runs in an
 * opaque origin, so everything the board wants from it goes through messages.
 * The server adds this to `raw` previews asked for with `?board=1`; the page
 * editor adds the same to the document it builds itself.
 */

const PREVIEW_REDIRECT_GUARD_MAX_HOPS = 15;
const PREVIEW_REDIRECT_GUARD_WINDOW_MS = 4000;
const PREVIEW_REDIRECT_GUARD_SELF_REFRESH_MIN_DELAY_MS = 2000;
const PREVIEW_REDIRECT_LOOP_MESSAGE = 'od:redirect-loop-blocked';

function previewHtmlHasLoadTimeLocationNavigation(source: string): boolean {
  if (/\blocation\s*\.\s*(?:reload|replace|assign)\s*\(/i.test(source)) return true;
  if (/\blocation\s*\.\s*href\s*=[^=]/i.test(source)) return true;
  if (/\b(?:window|document|self|top|parent)\s*\.\s*location\s*=[^=]/i.test(source)) return true;
  return false;
}

function buildPreviewSandboxShim(): string {
  return `<script data-od-sandbox-shim>(function(){
  function makeStore(){
    var data = {};
    var api = {
      getItem: function(k){ return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function(k, v){ data[k] = String(v); },
      removeItem: function(k){ delete data[k]; },
      clear: function(){ data = {}; },
      key: function(i){ return Object.keys(data)[i] || null; }
    };
    Object.defineProperty(api, 'length', { get: function(){ return Object.keys(data).length; } });
    return api;
  }
  function tryShim(name){
    var works = false;
    try { works = !!window[name] && typeof window[name].getItem === 'function'; void window[name].length; }
    catch (_) { works = false; }
    if (works) return;
    try { Object.defineProperty(window, name, { configurable: true, value: makeStore() }); }
    catch (_) { try { window[name] = makeStore(); } catch (__) {} }
  }
  tryShim('localStorage');
  tryShim('sessionStorage');
  function shimHistoryMethod(name){
    try {
      var h = window.history;
      var original = h && h[name];
      if (typeof original !== 'function') return;
      h[name] = function(state, title, url){
        try { return original.call(h, state, title, url); }
        catch (_) { return undefined; }
      };
    } catch (_) {}
  }
  shimHistoryMethod('pushState');
  shimHistoryMethod('replaceState');
  // A strict iframe blocks native form submission before a submit event is
  // dispatched. Preserve local JS handlers without invoking native navigation.
  var localSubmitActivations = new WeakMap();
  var localSubmitCounts = new WeakMap();
  document.addEventListener('submit', function(e){
    if (e.target instanceof HTMLFormElement) {
      localSubmitCounts.set(e.target, (localSubmitCounts.get(e.target) || 0) + 1);
    }
  }, true);
  function rememberLocalSubmit(e){
    if (!(e.target instanceof Element)) return;
    var control;
    if (e.type === 'click') {
      control = e.target.closest('button, input');
      if (!control || control.type !== 'submit') return;
    } else {
      if (e.key !== 'Enter' || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var input = e.target;
      if (!(input instanceof HTMLInputElement) || !/^(text|email|tel|url|search|password|number)$/.test(input.type)) return;
      var inputForm = input.form;
      if (!inputForm) return;
      control = Array.from(inputForm.elements).find(function(el){
        return (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.type === 'submit' && !el.matches(':disabled');
      });
    }
    if (!control || control.matches(':disabled') || !control.form) return;
    localSubmitActivations.set(e, { form: control.form, submitter: control, count: localSubmitCounts.get(control.form) || 0 });
  }
  function finishLocalSubmit(e){
    var activation = localSubmitActivations.get(e);
    if (!activation) return;
    // Let authored handlers and any native submit complete first. A genuine
    // submit or canceled action must never cause a second local mutation.
    setTimeout(function(){
      var form = activation.form;
      var submitter = activation.submitter;
      if (e.defaultPrevented || !form.isConnected || submitter.matches(':disabled')) return;
      if ((localSubmitCounts.get(form) || 0) !== activation.count) return;
      if (!form.noValidate && !submitter.formNoValidate && !form.reportValidity()) return;
      form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: submitter }));
    }, 0);
  }
  ['click', 'keydown'].forEach(function(type){
    document.addEventListener(type, rememberLocalSubmit, true);
    document.addEventListener(type, finishLocalSubmit);
  });
  function setLocalHash(hash){
    if (location.hash === hash) return;
    if (location.protocol === 'blob:') {
      // Chromium rejects fragment navigation of an opaque sandboxed blob.
      // A same-document history update keeps the artifact and its scripts alive.
      var oldUrl = location.href;
      try {
        history.pushState(null, '', oldUrl.split('#')[0] + hash);
        if (location.hash === hash) {
          window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: oldUrl, newURL: location.href }));
        }
      } catch (_) {}
      return;
    }
    location.hash = hash;
  }
  document.addEventListener('click', function(e){
    if (e.defaultPrevented) return;
    if (!e.target || !(e.target instanceof Element)) return;
    var link = e.target.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href');
    if (href === null) return;
    var isAnchor = href.indexOf('#') === 0 || href === '';
    if (isAnchor) {
      e.preventDefault();
      if (href === '' || href === '#') {
        window.scrollTo({ top: 0 });
        history.replaceState(null, '', ' ');
      } else {
        var targetId = href.slice(1);
        var target = targetId ? document.getElementById(targetId) : null;
        if (target) {
          target.scrollIntoView();
          if (location.hash === href) history.replaceState(null, '', ' ');
          setLocalHash(href);
        } else {
          // Hash routers do not have matching element IDs. Keep navigation
          // inside this document rather than following its asset base URL.
          setLocalHash(href);
        }
      }
    } else if (link.getAttribute('target') === '_blank') {
      e.preventDefault();
      var safe = false;
      try {
        var parsedUrl = new URL(href, location.href);
        safe = parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'mailto:';
      } catch (_) {}
      if (safe) window.open(href, '_blank', 'noopener,noreferrer');
    }
  });
})();</script>`;
}

function buildPreviewFocusGuard(): string {
  return `<script data-od-preview-focus-guard>(function(){
  var lastTrustedInputAt = 0;
  function userActivated(){ return Date.now() - lastTrustedInputAt < 1000; }
  function markTrustedInput(event){ if (event && event.isTrusted) lastTrustedInputAt = Date.now(); }
  document.addEventListener('pointerdown', function(event){ markTrustedInput(event); }, true);
  document.addEventListener('keydown', function(event){ markTrustedInput(event); }, true);
  try {
    var nativeWindowFocus = window.focus && window.focus.bind(window);
    Object.defineProperty(window, 'focus', {
      configurable: true,
      writable: true,
      value: function(){ if (userActivated() && nativeWindowFocus) return nativeWindowFocus(); }
    });
  } catch (_) {}
  try {
    var nativeElementFocus = HTMLElement.prototype.focus;
    Object.defineProperty(HTMLElement.prototype, 'focus', {
      configurable: true,
      writable: true,
      value: function(options){ if (userActivated()) return nativeElementFocus.call(this, options); }
    });
  } catch (_) {}
})();</script>`;
}

function buildPreviewRedirectGuard(
  options: { blockLoadTimeScriptRedirect?: boolean } = {},
): string {
  return `<script data-od-preview-redirect-guard>(function(){
  var NAME_PREFIX = '__odRedirectGuard=';
  var MAX_HOPS = ${PREVIEW_REDIRECT_GUARD_MAX_HOPS};
  var WINDOW_MS = ${PREVIEW_REDIRECT_GUARD_WINDOW_MS};
  var SELF_MIN_DELAY_MS = ${PREVIEW_REDIRECT_GUARD_SELF_REFRESH_MIN_DELAY_MS};
  var MESSAGE_TYPE = ${JSON.stringify(PREVIEW_REDIRECT_LOOP_MESSAGE)};
  var BLOCK_LOAD_TIME_SCRIPT_REDIRECT = ${options.blockLoadTimeScriptRedirect ? 'true' : 'false'};
  function nowMs(){ try { return Date.now(); } catch (_) { return 0; } }
  function readState(){
    try {
      var raw = window.name;
      if (typeof raw === 'string' && raw.indexOf(NAME_PREFIX) === 0) {
        var parsed = JSON.parse(raw.slice(NAME_PREFIX.length));
        if (parsed && typeof parsed.hops === 'number' && typeof parsed.windowStart === 'number') return parsed;
      }
    } catch (_) {}
    return null;
  }
  function writeState(state){
    try { window.name = NAME_PREFIX + JSON.stringify({ hops: state.hops, windowStart: state.windowStart }); } catch (_) {}
  }
  function clearState(){
    try { if (typeof window.name === 'string' && window.name.indexOf(NAME_PREFIX) === 0) window.name = ''; } catch (_) {}
  }
  function nextState(){
    var t = nowMs();
    var prev = readState();
    var withinWindow = prev && (t - prev.windowStart) <= WINDOW_MS;
    return { hops: (withinWindow ? prev.hops : 0) + 1, windowStart: withinWindow ? prev.windowStart : t };
  }
  function scheduleCandidateReset(state){
    try {
      if (typeof setTimeout !== 'function') return;
      setTimeout(function(){
        try {
          var current = readState();
          if (current && current.hops === state.hops && current.windowStart === state.windowStart) clearState();
        } catch (_) {}
      }, WINDOW_MS + 1);
    } catch (_) {}
  }
  function report(hops){
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: MESSAGE_TYPE, hops: hops }, '*');
      }
    } catch (_) {}
  }
  function recordScriptRedirectCandidate(){
    if (!BLOCK_LOAD_TIME_SCRIPT_REDIRECT) return;
    var state = nextState();
    if (state.hops > MAX_HOPS) {
      clearState();
      report(state.hops);
      return;
    }
    writeState(state);
    scheduleCandidateReset(state);
  }
  function metaRefreshes(){
    var out = [];
    try {
      var metas = document.getElementsByTagName('meta');
      for (var i = 0; i < metas.length; i++) {
        var equiv = metas[i].getAttribute ? metas[i].getAttribute('http-equiv') : null;
        if (equiv && String(equiv).toLowerCase() === 'refresh') out.push(metas[i]);
      }
    } catch (_) {}
    return out;
  }
  function parseContent(meta){
    var content = '';
    try { content = String(meta.getAttribute('content') || ''); } catch (_) {}
    var delayMatch = content.match(/^\\s*([0-9]+(?:\\.[0-9]+)?)/);
    var delayMs = delayMatch ? Math.round(parseFloat(delayMatch[1]) * 1000) : 0;
    var urlMatch = content.match(/[;,]\\s*url\\s*=\\s*['"]?\\s*([^'"\\s]+)/i);
    return { delayMs: delayMs, url: urlMatch ? urlMatch[1] : '' };
  }
  function currentArtifactHref(){
    try {
      var href = String(location.href || '');
      if (href === 'about:srcdoc') return String(document.baseURI || href);
      return href;
    } catch (_) { return ''; }
  }
  function isSelfTarget(url){
    if (!url) return true;
    try {
      var base = document.baseURI || location.href;
      return new URL(url, base).href === currentArtifactHref();
    } catch (_) { return false; }
  }
  function isFastSrcdocUrlHop(parsed){
    if (!parsed.url || parsed.delayMs > SELF_MIN_DELAY_MS) return false;
    try { return String(location.href || '') === 'about:srcdoc'; } catch (_) { return false; }
  }
  function neutralize(metas){
    for (var i = 0; i < metas.length; i++) {
      try { if (metas[i].parentNode) metas[i].parentNode.removeChild(metas[i]); } catch (_) {}
    }
    try { if (window.stop) window.stop(); } catch (_) {}
  }
  function evaluate(){
    var metas = metaRefreshes();
    if (!metas.length) {
      if (!BLOCK_LOAD_TIME_SCRIPT_REDIRECT) clearState();
      return;
    }
    var selfLoop = false;
    for (var i = 0; i < metas.length; i++) {
      var parsed = parseContent(metas[i]);
      if (parsed.delayMs <= SELF_MIN_DELAY_MS && isSelfTarget(parsed.url)) { selfLoop = true; break; }
      if (isFastSrcdocUrlHop(parsed)) { selfLoop = true; break; }
    }
    var state = nextState();
    if (selfLoop || state.hops > MAX_HOPS) {
      neutralize(metas);
      clearState();
      report(state.hops);
      return;
    }
    writeState(state);
  }
  recordScriptRedirectCandidate();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', evaluate);
  else evaluate();
})();</script>`;
}

const SNAPSHOT_BRIDGE = `<script data-od-board-snapshot>
(function(){
  if (window.__odBoardSnapshot) return;
  window.__odBoardSnapshot = true;
  var SNAPSHOT_STYLE_PROPS = [
    'display','position','box-sizing','width','height','min-width','max-width','min-height','max-height',
    'margin','margin-top','margin-right','margin-bottom','margin-left',
    'padding','padding-top','padding-right','padding-bottom','padding-left',
    'border','border-top','border-right','border-bottom','border-left','border-radius',
    'font','font-family','font-size','font-weight','font-style','line-height','letter-spacing',
    'color','background-color','opacity','transform','transform-origin','translate','rotate','scale','overflow','overflow-x','overflow-y',
    'white-space','text-align','vertical-align','object-fit','object-position',
    'flex','flex-direction','flex-wrap','flex-grow','flex-shrink','flex-basis',
    'grid','grid-template-columns','grid-template-rows','grid-column','grid-row',
    'gap','row-gap','column-gap','align-items','align-content','align-self',
    'justify-items','justify-content','justify-self','inset','top','right','bottom','left',
    'z-index','box-shadow','text-shadow',
    'background-image','background-size','background-position','background-repeat','background-origin','background-clip',
    'border-top-left-radius','border-top-right-radius','border-bottom-left-radius','border-bottom-right-radius',
    'border-collapse','border-spacing','outline','outline-offset','aspect-ratio','order','float','clear',
    'filter','backdrop-filter','clip-path','mix-blend-mode','mask-image','mask-size','mask-position','mask-repeat',
    'text-transform','text-decoration','text-overflow','text-indent','word-break','overflow-wrap','word-spacing','direction','writing-mode',
    'font-variant-numeric','font-feature-settings','list-style','-webkit-line-clamp','-webkit-box-orient','-webkit-text-fill-color',
    'fill','fill-opacity','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-dasharray','stroke-dashoffset','stroke-opacity'
  ];
  function copyComputedStyle(source, target){
    if (!source || !target || source.nodeType !== 1 || target.nodeType !== 1) return;
    var computed = window.getComputedStyle(source);
    var style = target.getAttribute('style') || '';
    // An authored style may end without the semicolon the next one needs.
    if (style && !/;\\s*$/.test(style)) style += ';';
    for (var i = 0; i < SNAPSHOT_STYLE_PROPS.length; i++){
      var prop = SNAPSHOT_STYLE_PROPS[i];
      var value = computed.getPropertyValue(prop);
      if (value) style += prop + ':' + value + ';';
    }
    target.setAttribute('style', style);
  }
  function syncElementState(source, target){
    var tag = source.tagName ? source.tagName.toLowerCase() : '';
    if (tag === 'img' && source.currentSrc) target.setAttribute('src', source.currentSrc);
    if (tag === 'input' || tag === 'textarea') target.setAttribute('value', source.value || '');
    if (tag === 'canvas') {
      try {
        var img = document.createElement('img');
        img.setAttribute('src', source.toDataURL('image/png'));
        img.setAttribute('style', target.getAttribute('style') || '');
        target.parentNode && target.parentNode.replaceChild(img, target);
      } catch (_) {}
    }
  }
  function inlineSnapshotStyles(originalRoot, cloneRoot){
    copyComputedStyle(originalRoot, cloneRoot);
    syncElementState(originalRoot, cloneRoot);
    var originals = originalRoot.querySelectorAll('*');
    var clones = cloneRoot.querySelectorAll('*');
    var count = Math.min(originals.length, clones.length, 3500);
    for (var i = 0; i < count; i++){
      copyComputedStyle(originals[i], clones[i]);
      syncElementState(originals[i], clones[i]);
    }
  }
  // Must run AFTER pruneHiddenSnapshotNodes: prune pairs originalRoot/cloneRoot
  // querySelectorAll('*') lists by index, so removing clone nodes (scripts,
  // links) before it shifts every later clone under the wrong original and the
  // misdirected removals can delete the visible content (or the body itself),
  // yielding a uniform "empty-render" frame.
  function stripSnapshotResources(cloneRoot){
    var scripts = cloneRoot.querySelectorAll('script');
    for (var s = scripts.length - 1; s >= 0; s--) scripts[s].remove();
    var links = cloneRoot.querySelectorAll('link[rel~="stylesheet"], link[rel~="preload"], link[rel~="preconnect"]');
    for (var l = links.length - 1; l >= 0; l--) links[l].remove();
    var styles = cloneRoot.querySelectorAll('style');
    for (var st = 0; st < styles.length; st++) {
      styles[st].textContent = (styles[st].textContent || '')
        .replace(/@import[^;]+;/gi, '')
        .replace(/@font-face\\s*\\{[^}]*\\}/gi, '');
    }
    // HTML tolerates attribute names XML rejects (@click, :href, {shorthand}).
    // One such attribute anywhere makes the whole foreignObject SVG unparseable,
    // so drop any attribute whose name is not a valid XML Name.
    var XML_NAME = /^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?$/;
    var all = cloneRoot.querySelectorAll('*');
    for (var e = 0; e < all.length; e++) {
      var attrs = all[e].attributes;
      for (var a = attrs.length - 1; a >= 0; a--) {
        if (!XML_NAME.test(attrs[a].name)) all[e].removeAttribute(attrs[a].name);
      }
    }
  }
  // innerHTML uses the HTML serializer, which emits void elements (<br>, <img>)
  // without self-closing slashes — invalid XML, so the foreignObject SVG image
  // fails to parse (img.onerror → 'snapshot image failed'). XMLSerializer emits
  // well-formed XHTML instead.
  function serializeSnapshotXhtml(node){
    try {
      var serializer = new XMLSerializer();
      var out = '';
      for (var i = 0; i < node.childNodes.length; i++) out += serializer.serializeToString(node.childNodes[i]);
      return out;
    } catch (_) { return node.innerHTML || ''; }
  }
  function pruneHiddenSnapshotNodes(originalRoot, cloneRoot){
    var originals = originalRoot.querySelectorAll('*');
    var clones = cloneRoot.querySelectorAll('*');
    var count = Math.min(originals.length, clones.length);
    var removals = [];
    for (var i = 0; i < count; i++){
      var original = originals[i];
      var clone = clones[i];
      if (!original || !clone || !clone.parentNode) continue;
      var computed = window.getComputedStyle(original);
      if (computed && (computed.display === 'none' || computed.visibility === 'hidden')) removals.push(clone);
    }
    for (var r = removals.length - 1; r >= 0; r--) {
      if (removals[r].parentNode) removals[r].parentNode.removeChild(removals[r]);
    }
  }
  function waitForImages(){
    var imgs = Array.prototype.slice.call(document.images || []);
    return Promise.all(imgs.map(function(img){
      if (img.complete) return Promise.resolve();
      return new Promise(function(resolve){
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      });
    }));
  }
  function scrollOffset(){
    var doc = document.documentElement;
    var body = document.body;
    return {
      x: Math.max(window.scrollX || 0, doc ? doc.scrollLeft || 0 : 0, body ? body.scrollLeft || 0 : 0),
      y: Math.max(window.scrollY || 0, doc ? doc.scrollTop || 0 : 0, body ? body.scrollTop || 0 : 0)
    };
  }
  function escapeAttribute(value){
    return String(value || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }
  function snapshotBackgroundColor(){
    try {
      var probe = window.getComputedStyle(document.body || document.documentElement);
      var bg = probe && probe.backgroundColor || '';
      if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return '#ffffff';
      return bg;
    } catch (_) { return '#ffffff'; }
  }
  function canvasLooksBlank(ctx, cw, ch){
    try {
      var data = ctx.getImageData(0, 0, cw, ch).data;
      var step = Math.max(4, Math.floor((cw * ch) / 4096)) * 4;
      var first = null, samples = 0;
      for (var i = 0; i + 3 < data.length; i += step){
        samples++;
        if (!first){ first = [data[i], data[i+1], data[i+2], data[i+3]]; continue; }
        if (Math.abs(data[i]-first[0]) > 6 || Math.abs(data[i+1]-first[1]) > 6 ||
            Math.abs(data[i+2]-first[2]) > 6 || Math.abs(data[i+3]-first[3]) > 6) return false;
      }
      return samples > 8;
    } catch (_) { return false; }
  }
  // A picture made from an SVG loads nothing from outside, so everything it
  // needs has to travel inside: images, backgrounds and fonts as data URLs.
  var ASSET_TIMEOUT_MS = 4000;
  var assets = {};
  function asDataUrl(address){
    if (/^data:/i.test(address)) return Promise.resolve(address);
    if (!assets[address]) {
      var loaded = fetch(address).then(function(response){
        if (!response.ok) throw new Error(String(response.status));
        return response.blob();
      }).then(function(blob){
        return new Promise(function(resolve, reject){
          var reader = new FileReader();
          reader.onload = function(){ resolve(String(reader.result)); };
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      });
      var late = new Promise(function(resolve){ setTimeout(function(){ resolve(null); }, ASSET_TIMEOUT_MS); });
      assets[address] = Promise.race([loaded, late]).catch(function(){ return null; });
    }
    return assets[address];
  }
  // Every url(...) of a CSS text, read against the address the text came from.
  function embedCssUrls(css, base){
    var pattern = /url\\(\\s*(?:"([^"]*)"|'([^']*)'|([^)"'\\s]+))\\s*\\)/g;
    var found = {};
    css.replace(pattern, function(_, a, b, c){
      var address = a || b || c;
      if (address && !/^(data:|#)/i.test(address)) found[address] = true;
      return '';
    });
    return Promise.all(Object.keys(found).map(function(address){
      var full;
      try { full = new URL(address, base).href; } catch (_) { return null; }
      return asDataUrl(full).then(function(data){ if (data) found[address] = data; });
    })).then(function(){
      return css.replace(pattern, function(whole, a, b, c){
        var data = found[a || b || c];
        return typeof data === 'string' ? 'url("' + data + '")' : whole;
      });
    });
  }
  function usesRange(range, letters){
    if (!range) return true;
    return range.split(',').some(function(part){
      var match = /U\\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(part);
      if (!match) return true;
      var low = parseInt(match[1].replace(/\\?/g, '0'), 16);
      var high = parseInt(match[2] || match[1].replace(/\\?/g, 'F'), 16);
      return letters.some(function(code){ return code >= low && code <= high; });
    });
  }
  // The page's own rules: they carry what computed styles cannot, pseudo-elements
  // above all. Font files only for the letters that are on the page.
  function pageCss(){
    var letters = {};
    Array.from(document.body ? document.body.textContent || '' : '').forEach(function(letter){ letters[letter.codePointAt(0)] = true; });
    letters = Object.keys(letters).map(Number);
    var sheets = Array.prototype.map.call(document.styleSheets, function(sheet){
      if (sheet.disabled || (sheet.media && sheet.media.mediaText && !window.matchMedia(sheet.media.mediaText).matches)) return '';
      var base = sheet.href || document.baseURI;
      var text;
      try {
        text = Promise.resolve(Array.prototype.map.call(sheet.cssRules, function(rule){ return rule.cssText; }).join('\\n'));
      } catch (_) {
        // Another origin's sheet keeps its rules to itself but may let us read the file.
        text = sheet.href ? fetch(sheet.href).then(function(response){ return response.ok ? response.text() : ''; }) : Promise.resolve('');
      }
      return text.then(function(css){
        var used = css.replace(/\\/\\*[\\s\\S]*?\\*\\//g, '').replace(/@import[^;]+;/gi, '').replace(/@font-face\\s*\\{[^}]*\\}/gi, function(face){
          var range = /unicode-range\\s*:\\s*([^;}]+)/i.exec(face);
          return usesRange(range && range[1], letters) ? face : '';
        });
        return embedCssUrls(used, base);
      }).catch(function(){ return ''; });
    });
    return Promise.all(sheets).then(function(parts){
      // Styles are pinned to what is on screen; nothing should play from its start.
      return parts.join('\\n') + '\\n*,*::before,*::after{animation:none!important;transition:none!important}';
    });
  }
  function embedImages(clone){
    var images = Array.prototype.slice.call(clone.querySelectorAll('img[src], image'));
    return Promise.all(images.map(function(img){
      var name = img.hasAttribute('src') ? 'src' : 'href';
      var address = img.getAttribute(name) || img.getAttribute('xlink:href');
      ['srcset', 'sizes', 'loading'].forEach(function(attribute){ img.removeAttribute(attribute); });
      var full;
      try { full = new URL(address, document.baseURI).href; } catch (_) { return null; }
      return asDataUrl(full).then(function(data){
        if (data) img.setAttribute(name, data);
        // A picture nobody can read is an empty box, not a broken-image sign.
        else if (name === 'src') { img.removeAttribute('src'); img.removeAttribute('alt'); }
      });
    }));
  }
  function embedInlineStyles(clone){
    var styled = Array.prototype.filter.call(clone.querySelectorAll('[style*="url("]'), function(el){
      return /url\\((?!\\s*["']?(data:|#))/i.test(el.getAttribute('style'));
    });
    return Promise.all(styled.map(function(el){
      return embedCssUrls(el.getAttribute('style'), document.baseURI).then(function(style){ el.setAttribute('style', style); });
    }));
  }
  function escapeXmlText(value){ return value.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function renderSnapshot(id){
    var w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    var h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    var dpr = window.devicePixelRatio || 1;
    var bgColor = snapshotBackgroundColor();
    var docW = Math.max(w, document.documentElement.scrollWidth || 0, document.body ? document.body.scrollWidth : 0);
    var docH = Math.max(h, document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
    var clone = document.documentElement.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    inlineSnapshotStyles(document.documentElement, clone);
    pruneHiddenSnapshotNodes(document.documentElement, clone);
    stripSnapshotResources(clone);
    Promise.all([pageCss(), embedImages(clone), embedInlineStyles(clone)]).then(function(parts){
      drawSnapshot(id, clone, parts[0], w, h, docW, docH, dpr, bgColor);
    }).catch(function(err){
      window.parent.postMessage({ type: 'od:snapshot:result', id: id, error: String(err && err.message || err) }, '*');
    });
  }
  function drawSnapshot(id, clone, css, w, h, docW, docH, dpr, bgColor){
    var scroll = scrollOffset();
    var cloneBody = clone.querySelector('body');
    var rootStyle = clone.getAttribute('style') || '';
    var bodyStyle = cloneBody ? cloneBody.getAttribute('style') || '' : '';
    var bodyContent = serializeSnapshotXhtml(cloneBody || clone);
    var wrapperStyle = rootStyle + bodyStyle +
      'margin:0;position:relative;left:' + (-scroll.x) + 'px;top:' + (-scroll.y) + 'px;' +
      'width:' + docW + 'px;height:' + docH + 'px;overflow:visible;';
    var html = '<div xmlns="http://www.w3.org/1999/xhtml" style="' + escapeAttribute(wrapperStyle) + '">' + bodyContent + '</div>';
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<foreignObject x="0" y="0" width="' + docW + '" height="' + docH + '"><style xmlns="http://www.w3.org/1999/xhtml">' + escapeXmlText(css) + '</style>' + html + '</foreignObject></svg>';
    var img = new Image();
    img.onload = function(){
      try {
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.max(1, Math.floor(h * dpr));
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.scale(dpr, dpr);
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        if (canvasLooksBlank(ctx, canvas.width, canvas.height)) {
          window.parent.postMessage({ type: 'od:snapshot:result', id: id, error: 'empty-render' }, '*');
          return;
        }
        window.parent.postMessage({ type: 'od:snapshot:result', id: id, dataUrl: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height }, '*');
      } catch (err) {
        window.parent.postMessage({ type: 'od:snapshot:result', id: id, error: String(err && err.message || err) }, '*');
      }
    };
    img.onerror = function(){
      window.parent.postMessage({ type: 'od:snapshot:result', id: id, error: 'snapshot image failed' }, '*');
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  // Words of the page with their place in the picture, one entry per line a word
  // is on, so a PDF of the picture can still be searched and copied from.
  var MAX_WORDS = 20000;
  function collectWords(){
    var words = [];
    var w = window.innerWidth, h = window.innerHeight;
    var range = document.createRange();
    function push(text, rect){
      if (!text || rect.width < 1 || rect.height < 1) return;
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= w || rect.top >= h) return;
      words.push({ text: text, x: rect.left, y: rect.top, w: rect.width, h: rect.height });
    }
    var walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    for (var node = walker.nextNode(); node && words.length < MAX_WORDS; node = walker.nextNode()) {
      var parent = node.parentElement;
      if (!parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) continue;
      if (parent.checkVisibility && !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      var pattern = /\\S+/g;
      for (var match = pattern.exec(node.data); match; match = pattern.exec(node.data)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        var rects = range.getClientRects();
        if (rects.length === 1) { push(match[0], rects[0]); continue; }
        // Broken over lines: take it letter by letter and join what shares a line.
        var line = null, offset = match.index;
        Array.from(match[0]).forEach(function(letter){
          range.setStart(node, offset);
          offset += letter.length;
          range.setEnd(node, offset);
          var rect = range.getBoundingClientRect();
          if (line && Math.abs(rect.top - line.top) < rect.height / 2) {
            line.text += letter;
            line.left = Math.min(line.left, rect.left);
            line.right = Math.max(line.right, rect.right);
          } else {
            if (line) push(line.text, { left: line.left, right: line.right, top: line.top, bottom: line.top + line.height, width: line.right - line.left, height: line.height });
            line = { text: letter, left: rect.left, right: rect.right, top: rect.top, height: rect.height };
          }
        });
        if (line) push(line.text, { left: line.left, right: line.right, top: line.top, bottom: line.top + line.height, width: line.right - line.left, height: line.height });
      }
    }
    return words;
  }
  window.addEventListener('message', function(ev){
    var data = ev && ev.data;
    if (data && data.type === 'od:page-words' && data.id) {
      var words = [];
      try { words = collectWords(); } catch (_) {}
      window.parent.postMessage({ type: 'od:page-words:result', id: String(data.id), words: words }, '*');
      return;
    }
    if (!data || data.type !== 'od:snapshot' || !data.id) return;
    waitForImages().then(function(){ renderSnapshot(String(data.id)); });
  });
})();
</script>`;

/** Answers the board: comment picking, links between pages, Escape and scrolling. Sleeps until asked. */
const PAGE_BRIDGE = `<script data-od-board-page>
(function(){
  if (window.__odBoardPage) return;
  window.__odBoardPage = true;
  var picking = false;
  var box = document.createElement('div');
  box.setAttribute('data-od-board-hover', '');
  box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid Highlight;background:color-mix(in srgb, Highlight 14%, transparent);border-radius:3px;display:none';
  function post(message){ window.parent.postMessage(message, '*'); }
  function selectorOf(el){
    var parts = [];
    for (var node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1) { parts.unshift('#' + CSS.escape(node.id)); break; }
      if (node === document.body) { parts.unshift('body'); break; }
      var index = 1;
      for (var before = node.previousElementSibling; before; before = before.previousElementSibling) if (before.localName === node.localName) index++;
      parts.unshift(CSS.escape(node.localName) + ':nth-of-type(' + index + ')');
    }
    return parts.join(' > ');
  }
  function targetOf(el){
    var rect = el.getBoundingClientRect();
    var text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    return {
      type: 'od:comment-target',
      selector: selectorOf(el),
      elementId: el.id || '',
      tagName: el.localName,
      label: (el.getAttribute('aria-label') || text || el.localName).slice(0, 48),
      text: text.slice(0, 240),
      htmlHint: el.outerHTML.slice(0, 320),
      position: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
      viewport: { width: innerWidth, height: innerHeight },
      scroll: { x: Math.round(scrollX), y: Math.round(scrollY) }
    };
  }
  function pickable(event){
    var el = event.target;
    return el && el.nodeType === 1 && el !== document.documentElement ? el : null;
  }
  function pageOf(link){
    if (!link || link.hasAttribute('download')) return null;
    var aim = String(link.getAttribute('target') || '').toLowerCase();
    var href = link.getAttribute('href');
    if ((aim && aim !== '_self') || !href || href.charAt(0) === '#') return null;
    try {
      var base = new URL(document.baseURI);
      var next = new URL(href, base);
      var root = /^.*\\/design\\/raw\\/[^/]+\\/(?:~t\\/[^/]+\\/)?/.exec(base.pathname);
      if (next.origin !== base.origin || !root || next.pathname.indexOf(root[0]) !== 0) return null;
      var file = decodeURIComponent(next.pathname.slice(root[0].length));
      if (!/\\.html?$/i.test(file) || file.split('/').some(function(part){ return !part || part === '.' || part === '..'; })) return null;
      return { type: 'od:preview-open-file', fileName: file, hash: next.hash || '' };
    } catch (_) { return null; }
  }
  window.addEventListener('message', function(event){
    var data = event.data;
    if (event.source !== window.parent || !data) return;
    if (data.type === 'od:comment-mode') {
      picking = !!data.enabled;
      if (!picking) box.remove();
    } else if (data.type === 'od:preview-scroll-restore') {
      window.scrollTo(Number(data.frameLeft) || 0, Number(data.frameTop) || 0);
    }
  });
  document.addEventListener('pointermove', function(event){
    var el = picking && pickable(event);
    if (!el) return;
    var rect = el.getBoundingClientRect();
    if (!box.isConnected) document.documentElement.appendChild(box);
    box.style.display = 'block';
    box.style.left = rect.left + 'px'; box.style.top = rect.top + 'px';
    box.style.width = rect.width + 'px'; box.style.height = rect.height + 'px';
  }, true);
  document.addEventListener('click', function(event){
    if (picking) {
      event.preventDefault();
      event.stopPropagation();
      var el = pickable(event);
      if (el) post(targetOf(el));
      return;
    }
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var page = pageOf(event.target && event.target.closest ? event.target.closest('a[href]') : null);
    if (!page) return;
    event.preventDefault();
    post(page);
  }, true);
  // The board cannot hear keys pressed in here.
  window.addEventListener('keydown', function(event){
    if (event.key === 'Escape' && !event.defaultPrevented) post({ type: 'od:preview-escape' });
  });
  var scrolling = false;
  window.addEventListener('scroll', function(){
    if (scrolling) return;
    scrolling = true;
    requestAnimationFrame(function(){
      scrolling = false;
      post({ type: 'od:preview-scroll', canvasLeft: scrollX, canvasTop: scrollY, frameLeft: scrollX, frameTop: scrollY });
    });
  }, { passive: true });
})();
</script>`;

export function afterHeadOpen(html: string, markup: string): string {
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, match => match + markup);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, match => `${match}<head>${markup}</head>`);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? '';
  return doctype + markup + html.slice(doctype.length);
}

export function beforeBodyClose(html: string, markup: string): string {
  const close = html.toLowerCase().lastIndexOf('</body');
  return close < 0 ? html + markup : html.slice(0, close) + markup + html.slice(close);
}

/** A project page as the board shows it: guarded, and able to answer the board. */
export function boardPageHtml(html: string): string {
  const guards = buildPreviewSandboxShim()
    + buildPreviewRedirectGuard({ blockLoadTimeScriptRedirect: previewHtmlHasLoadTimeLocationNavigation(html) })
    + buildPreviewFocusGuard();
  return beforeBodyClose(afterHeadOpen(html, guards), PAGE_BRIDGE + SNAPSHOT_BRIDGE);
}
