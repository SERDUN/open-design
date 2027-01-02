/**
 * Runs `.dc.html` pages, the component format of Claude Design canvases, as
 * ordinary pages. An exported canvas refers to a `support.js` next to each page
 * that the export does not have to contain; this is what the import puts there.
 *
 * Covered: `{{ path }}` holes, `<sc-if>`, `<sc-for>`, `<dc-import>`, `<helmet>`,
 * events, refs, `state` and `setState`. Not covered: `<x-import>`.
 *
 * The page is rendered in place from its own markup. What stands in the file is
 * what is on screen, so the element editor and comments keep working on it.
 */
export const DC_PAGE_RUNTIME = `// Runs this folder's .dc.html pages. Written by Open Design on import.
(function(){
  if (window.__odDcPages) return;
  window.__odDcPages = true;

  class DCLogic {
    constructor(props){ this.props = props || {}; this.state = {}; }
    setState(change, done){
      var next = typeof change === 'function' ? change(this.state, this.props) : change;
      this.state = Object.assign({}, this.state, next);
      schedule(done && done.bind(this));
    }
    forceUpdate(done){ schedule(done && done.bind(this)); }
    renderVals(){ return {}; }
  }
  window.DCLogic = DCLogic;

  var HOLE = /\\{\\{\\s*([^{}]*?)\\s*\\}\\}/g;
  var WHOLE = /^\\s*\\{\\{\\s*([^{}]*?)\\s*\\}\\}\\s*$/;
  var OWN_ATTRIBUTES = /^(value|list|as|hint-.*)$/;
  var definitions = {};
  var instances = {};
  var seen = {};
  var fresh = [];
  var pending = false;
  var afterRender = [];
  var root = null;

  function lookup(path, scope){
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (path === 'null') return null;
    if (path === 'undefined' || path === '') return undefined;
    if (/^-?\\d+(\\.\\d+)?$/.test(path)) return Number(path);
    var quoted = /^(['"])(.*)\\1$/.exec(path);
    if (quoted) return quoted[2];
    return path.split('.').reduce(function(value, key){ return value == null ? undefined : value[key]; }, scope);
  }
  function asText(value){ return value == null || value === true || value === false ? '' : String(value); }
  function fill(text, scope){ return text.replace(HOLE, function(_, path){ return asText(lookup(path, scope)); }); }
  function evaluate(text, scope){
    var whole = WHOLE.exec(text);
    return whole ? lookup(whole[1], scope) : fill(text, scope);
  }
  function kebab(name){ return name.replace(/[A-Z]/g, function(letter){ return '-' + letter.toLowerCase(); }); }
  function camel(name){ return name.replace(/-([a-z])/g, function(_, letter){ return letter.toUpperCase(); }); }

  // --- components ---------------------------------------------------------
  function define(name, doc){
    var host = doc.querySelector('x-dc');
    var script = doc.querySelector('script[data-dc-script]');
    var Component = DCLogic;
    if (script) {
      try {
        Component = new Function('DCLogic', script.textContent + '\\n;return typeof Component === "undefined" ? DCLogic : Component;')(DCLogic);
      } catch (error) { console.error('[dc] ' + name, error); }
    }
    var template = document.createElement('template');
    if (host) Array.from(host.childNodes).forEach(function(node){ template.content.appendChild(node.cloneNode(true)); });
    template.content.querySelectorAll('helmet').forEach(function(helmet){
      Array.from(helmet.children).forEach(function(node){
        var key = node.outerHTML;
        if (!seen[key]) { seen[key] = true; document.head.appendChild(document.importNode(node, true)); }
      });
      helmet.remove();
    });
    return { Component: Component, template: template };
  }
  function component(name){
    if (!Object.prototype.hasOwnProperty.call(definitions, name)) {
      definitions[name] = null;
      fetch(new URL(name + '.dc.html', document.baseURI)).then(function(response){
        if (!response.ok) throw new Error(String(response.status));
        return response.text();
      }).then(function(source){
        definitions[name] = define(name, new DOMParser().parseFromString(source, 'text/html'));
        schedule();
      }).catch(function(error){ console.error('[dc] ' + name + '.dc.html', error); });
    }
    return definitions[name];
  }
  function mount(key, definition, props){
    var held = instances[key];
    if (!held || held.definition !== definition) {
      var logic = new definition.Component(props);
      logic.props = props;
      held = instances[key] = { definition: definition, logic: logic };
      fresh.push(logic);
    }
    held.logic.props = props;
    held.used = true;
    var values = {};
    try { values = held.logic.renderVals() || {}; } catch (error) { console.error('[dc]', error); }
    return render(definition.template.content.childNodes, values, key);
  }

  // --- markup -------------------------------------------------------------
  function render(nodes, scope, key){
    var out = document.createDocumentFragment();
    Array.from(nodes).forEach(function(node, index){
      var made = renderNode(node, scope, key + '/' + index);
      if (made) out.appendChild(made);
    });
    return out;
  }
  function renderNode(node, scope, key){
    if (node.nodeType === 3) return document.createTextNode(fill(node.data, scope));
    if (node.nodeType !== 1) return null;
    var tag = node.localName;
    if (tag === 'sc-if') return evaluate(node.getAttribute('value') || '', scope) ? render(node.childNodes, scope, key) : null;
    if (tag === 'sc-for') {
      var all = document.createDocumentFragment();
      var list = evaluate(node.getAttribute('list') || '', scope);
      Array.from(list || []).forEach(function(item, index){
        var inner = Object.create(scope);
        inner[node.getAttribute('as') || 'item'] = item;
        inner.$index = index;
        all.appendChild(render(node.childNodes, inner, key + ':' + (item && item.id != null ? item.id : index)));
      });
      return all;
    }
    if (tag === 'dc-import') {
      var definition = component(node.getAttribute('name') || '');
      if (definition) {
        var mounted = mount(key, definition, propsOf(node, scope));
        // On screen the import is what it became; that is where it can be picked.
        var top = mounted.firstElementChild;
        if (top) {
          Array.from(node.attributes).forEach(function(attribute){
            if (attribute.name.indexOf('data-od-') === 0) top.setAttribute(attribute.name, attribute.value);
          });
          if (node.hasAttribute('data-od-source-path')) top.setAttribute('data-od-component', node.getAttribute('name') || '');
        }
        return mounted;
      }
      var size = (node.getAttribute('hint-size') || ',').split(',');
      var room = document.createElement('div');
      room.style.width = size[0];
      room.style.height = size[1] || '';
      return room;
    }
    var el = node.cloneNode(false);
    var holes = false;
    Array.from(node.attributes).forEach(function(attribute){
      if (attribute.value.indexOf('{{') < 0) return;
      setAttribute(el, attribute.name, evaluate(attribute.value, scope));
    });
    Array.from(node.childNodes).forEach(function(child){
      if (child.nodeType === 3 && child.data.indexOf('{{') >= 0) holes = true;
    });
    // Its words come from the component, so typing over them would lose the hole.
    if (holes && !el.hasAttribute('data-od-edit')) el.setAttribute('data-od-edit', 'container');
    el.appendChild(render(node.childNodes, scope, key));
    // A choice can only be made once its options are there.
    if (tag === 'select' && el.hasAttribute('value')) el.value = el.getAttribute('value');
    return el;
  }
  function propsOf(node, scope){
    var props = {};
    Array.from(node.attributes).forEach(function(attribute){
      if (attribute.name === 'name' || OWN_ATTRIBUTES.test(attribute.name) || attribute.name.indexOf('data-od-') === 0) return;
      props[camel(attribute.name)] = evaluate(attribute.value, scope);
    });
    // "value" and "list" are ordinary props of a component.
    ['value', 'list'].forEach(function(name){
      if (node.hasAttribute(name)) props[name] = evaluate(node.getAttribute(name), scope);
    });
    return props;
  }
  function setAttribute(el, name, value){
    if (/^on[a-z]/.test(name)) {
      el.removeAttribute(name);
      if (typeof value !== 'function') return;
      var type = name.slice(2);
      if (type === 'change' && /^(input|textarea)$/.test(el.localName) && !/^(checkbox|radio|file)$/.test(el.type)) type = 'input';
      if (type === 'doubleclick') type = 'dblclick';
      (el.__dcEvents = el.__dcEvents || {})[type] = value;
      return;
    }
    if (name === 'ref') {
      el.removeAttribute(name);
      if (typeof value === 'function') value(el);
      else if (value) value.current = el;
      return;
    }
    if (name === 'style' && value && typeof value === 'object') {
      el.removeAttribute(name);
      Object.keys(value).forEach(function(key){
        var entry = value[key];
        var unitless = /^(opacity|zIndex|fontWeight|lineHeight|flex|flexGrow|flexShrink|order|zoom)$/.test(key);
        el.style.setProperty(kebab(key), typeof entry === 'number' && entry && !unitless ? entry + 'px' : asText(entry));
      });
      return;
    }
    if (value == null || value === false) el.removeAttribute(name);
    else el.setAttribute(name, value === true ? '' : String(value));
    if (name === 'value' && 'value' in el) el.value = asText(value);
    if (name === 'checked') el.checked = !!value;
  }

  // --- update -------------------------------------------------------------
  function listen(el){
    if (!el.__dcEvents) return;
    el.__dcListening = el.__dcListening || {};
    Object.keys(el.__dcEvents).forEach(function(type){
      if (el.__dcListening[type]) return;
      el.__dcListening[type] = true;
      el.addEventListener(type, function(event){
        var handler = el.__dcEvents && el.__dcEvents[type];
        if (handler) handler(event);
      });
    });
  }
  /** Bring what is on screen in line with a new rendering, keeping its elements. */
  function morph(from, to){
    var next = Array.from(to.childNodes);
    var old = Array.from(from.childNodes);
    next.forEach(function(node, index){
      var current = old[index];
      if (!current) { from.appendChild(node); return; }
      if (current.nodeType !== node.nodeType || current.nodeName !== node.nodeName) { from.replaceChild(node, current); return; }
      if (node.nodeType === 3) { if (current.data !== node.data) current.data = node.data; return; }
      Array.from(current.attributes).forEach(function(attribute){
        if (!node.hasAttribute(attribute.name) && attribute.name.indexOf('data-od-') !== 0) current.removeAttribute(attribute.name);
      });
      Array.from(node.attributes).forEach(function(attribute){
        if (current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
      });
      current.__dcEvents = node.__dcEvents;
      if ('value' in node && current.value !== node.value && node.hasAttribute('value')) current.value = node.value;
      if ('checked' in node) current.checked = node.checked;
      morph(current, node);
    });
    old.slice(next.length).forEach(function(node){ node.remove(); });
  }
  function call(logic, name, a, b){
    if (typeof logic[name] !== 'function') return;
    try { logic[name](a, b); } catch (error) { console.error('[dc]', error); }
  }
  function update(){
    pending = false;
    Object.keys(instances).forEach(function(key){ instances[key].used = false; });
    morph(root.host, mount('', root.definition, root.props));
    root.host.querySelectorAll('*').forEach(listen);
    var born = fresh.splice(0);
    Object.keys(instances).forEach(function(key){
      var held = instances[key];
      if (!held.used) {
        delete instances[key];
        call(held.logic, 'componentWillUnmount');
      } else if (born.indexOf(held.logic) < 0) call(held.logic, 'componentDidUpdate', held.logic.props, held.logic.state);
    });
    born.forEach(function(logic){ call(logic, 'componentDidMount'); });
    afterRender.splice(0).forEach(function(done){ done(); });
    // Whoever measured the page has to measure again.
    window.dispatchEvent(new Event('resize'));
  }
  function schedule(done){
    if (done) afterRender.push(done);
    if (pending || !root) return;
    pending = true;
    Promise.resolve().then(update);
  }
  /** On its own a component shows the values its tweaks start from. */
  function defaults(){
    var script = document.querySelector('script[data-dc-script]');
    var props = {};
    try {
      var spec = JSON.parse(script.getAttribute('data-props') || '{}');
      Object.keys(spec).forEach(function(name){
        if (name[0] !== '$' && spec[name] && 'default' in spec[name]) props[name] = spec[name].default;
      });
    } catch (error) {}
    return props;
  }
  function start(){
    var host = document.querySelector('x-dc');
    if (!host) return;
    root = { host: host, definition: define('page', document), props: defaults() };
    host.style.display = 'contents';
    host.textContent = '';
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
`;
