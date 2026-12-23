/* Seasonal looks (Christmas for now): snow and fairy lights from 1 December to 6 January.
   Auto / Off / Preview is saved on this device. Any element with data-seasonal-setting gets the picker. */
(function () {
  var KEY = "seasonal-mode";
  function mode() { try { return localStorage.getItem(KEY) || "auto"; } catch (e) { return "auto"; } }
  function setMode(m) { try { localStorage.setItem(KEY, m); } catch (e) {} apply(); }
  function christmasDates(d) { d = d || new Date(); return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6); }
  function on() { var m = mode(); return m === "preview" || (m === "auto" && christmasDates()); }

  var cv = null, raf = 0;
  var flakes = [];
  for (var i = 0; i < 42; i++) flakes.push({ x: Math.random(), y: Math.random(), r: 1.5 + Math.random() * 3, s: 0.4 + Math.random() * 0.6, ph: Math.random() * 6.28 });
  var bulbs = ["#E0303F", "#F5C451", "#3BB273", "#4FA3F7"];

  function draw(ts) {
    var t = (ts / 14000) % 1, dpr = window.devicePixelRatio || 1;
    var w = innerWidth, h = innerHeight;
    if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
    var c = cv.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    var dark = matchMedia("(prefers-color-scheme: dark)").matches;
    flakes.forEach(function (f) {
      var y = ((f.y + t * f.s * 2) % 1) * (h + 20) - 10;
      var x = f.x * w + Math.sin(t * 6.28 * 3 + f.ph) * 14;
      c.globalAlpha = Math.min(0.9, 0.43 + 0.47 * f.s);
      c.fillStyle = dark ? "#FFFFFF" : "#8DB8E8";
      c.beginPath(); c.arc(x, y, f.r, 0, 6.283); c.fill();
    });
    var top = 4, sag = 10, step = w / 6;
    c.globalAlpha = 0.6; c.strokeStyle = "#335544"; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, top);
    for (var x0 = 0; x0 < w; x0 += step) c.quadraticCurveTo(x0 + step / 2, top + sag, x0 + step, top);
    c.stroke();
    for (var k = 0; k < 12; k++) {
      var bx = (k + 0.5) * w / 12, u = (bx % step) / step;
      var by = top + sag * 2 * u * (1 - u) + 4;
      var tw = 0.55 + 0.45 * Math.sin(t * 6.283 * 7 + k * 1.3);
      c.fillStyle = bulbs[k % 4];
      c.globalAlpha = 0.35 * tw; c.beginPath(); c.arc(bx, by, 7, 0, 6.283); c.fill();
      c.globalAlpha = 0.6 + 0.4 * tw; c.beginPath(); c.arc(bx, by, 3.6, 0, 6.283); c.fill();
    }
    c.globalAlpha = 1;
    raf = requestAnimationFrame(draw);
  }

  function apply() {
    if (on() && !cv) {
      cv = document.createElement("canvas");
      cv.setAttribute("aria-hidden", "true");
      cv.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483646;margin-top:env(safe-area-inset-top)";
      document.body.appendChild(cv);
      raf = requestAnimationFrame(draw);
    } else if (!on() && cv) {
      cancelAnimationFrame(raf); cv.remove(); cv = null;
    }
    document.querySelectorAll("[data-seasonal-setting] select").forEach(function (s) { s.value = mode(); });
  }

  function settings() {
    document.querySelectorAll("[data-seasonal-setting]").forEach(function (el) {
      if (el.querySelector("select")) return;
      el.innerHTML = '<label style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span><b>Seasonal looks</b><br><small style="opacity:.75">Snow and fairy lights from 1 December to 6 January. Preview shows them now.</small></span>' +
        '<select style="margin-left:auto;padding:6px 10px;border-radius:10px"><option value="auto">Auto</option><option value="off">Off</option><option value="preview">Preview</option></select></label>';
      el.querySelector("select").addEventListener("change", function (e) { setMode(e.target.value); });
    });
  }

  function start() { settings(); apply(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  window.Seasonal = { on: on, mode: mode, set: setMode, settings: settings };
})();
