/* Draws the sliding pill for every [data-glass] group and bends the background where the browser can.
   It only watches which button the page has marked (aria-selected, aria-pressed, .on or .active). The page's own code stays in charge. */
(function(){
"use strict";
var n = 0, q = 0, bend = !!window.chrome && CSS.supports("backdrop-filter", "url(#a) blur(1px)");
function picked(b){
  if(b._cwg || !(b.hasAttribute("aria-selected") || b.hasAttribute("aria-pressed"))) return b.classList.contains("on") || b.classList.contains("active");
  return b.getAttribute("aria-selected") === "true" || b.getAttribute("aria-pressed") === "true";
}
function set(e, k, v){ if(e.style.getPropertyValue(k) !== v) e.style.setProperty(k, v); }
function draw(g){
  var k = [].slice.call(g.children).filter(function(c){ return c.tagName === "BUTTON"; }), b = k.filter(picked)[0], w = g.offsetWidth; if(!w) return;
  g.classList.toggle("many", k.length > 3); g.classList.toggle("odd", k.length % 2 === 1);
  k.forEach(function(x){ if(x._cwg || !(x.hasAttribute("aria-selected") || x.hasAttribute("aria-pressed"))){ x._cwg = 1; var v = String(x === b); if(x.getAttribute("aria-pressed") !== v) x.setAttribute("aria-pressed", v); } });
  set(g, "--w", (b ? b.offsetWidth : 0) + "px"); if(b){ set(g, "--h", b.offsetHeight + "px"); set(g, "--x", b.offsetLeft + "px"); set(g, "--y", b.offsetTop + "px"); }
  if(!g.classList.contains("rdy")) requestAnimationFrame(function(){ requestAnimationFrame(function(){ g.classList.add("rdy"); }); });
  if(bend && g.getAttribute("data-glass") === "glass") lens(g, g.offsetWidth, g.offsetHeight);
}
function lens(g, w, h){
  if(g._l === w + "x" + h) return; g._l = w + "x" + h;
  var id = g._id || (g._id = "cwg" + ++n), r = Math.min(h / 2, 28), e = 16, c = document.createElement("canvas"); c.width = w; c.height = h;
  var x = c.getContext("2d"), im = x.createImageData(w, h);
  for(var j = 0; j < h; j++) for(var i = 0; i < w; i++){
    var dx = i - Math.max(r, Math.min(w - r, i)), dy = j - Math.max(r, Math.min(h - r, j)), d = Math.sqrt(dx * dx + dy * dy) || 1, k = Math.max(0, 1 - (r - d) / e), s = k * k, o = (j * w + i) * 4;
    im.data[o] = 128 - dx / d * s * 127; im.data[o + 1] = 128 - dy / d * s * 127; im.data[o + 2] = 128; im.data[o + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  var old = document.getElementById(id + "s"); if(old) old.remove();
  document.body.insertAdjacentHTML("beforeend", '<svg id="' + id + 's" width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="' + id + '" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feImage href="' + c.toDataURL() + '" x="0" y="0" width="' + w + '" height="' + h + '" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="34" xChannelSelector="R" yChannelSelector="G"/></filter></svg>');
  set(g, "--lens", "url(#" + id + ")"); g.classList.add("lens");
}
function all(){ q = 0; [].forEach.call(document.querySelectorAll("[data-glass]"), draw); }
function ask(){ if(!q) q = requestAnimationFrame(all); }
new MutationObserver(ask).observe(document.documentElement, { subtree:true, childList:true, attributes:true, attributeFilter:["aria-selected", "aria-pressed", "class", "hidden", "data-glass"] });
addEventListener("resize", ask); addEventListener("load", ask); ask();
window.CWGlass = { draw:ask };
})();
