// Scroll effects for the public website. The page is complete without this file: it only adds movement and menu tabs.
(function () {
  var root = document.documentElement;
  var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var all = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  if (!("IntersectionObserver" in window)) return;
  root.classList.add("js");

  // the menu button
  var button = document.querySelector(".burger"), links = document.querySelector(".links");
  function open(yes) { links.classList.toggle("open", yes); button.setAttribute("aria-expanded", String(yes)); }
  button.addEventListener("click", function () { open(!links.classList.contains("open")); });
  links.addEventListener("click", function () { open(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") open(false); });
  document.addEventListener("click", function (e) { if (!links.contains(e.target) && !button.contains(e.target)) open(false); });

  // menu tabs
  var tabs = all(".tab");
  function show(key) {
    all(".panel").forEach(function (p) { p.classList.toggle("on", p.id === "m-" + key); });
    tabs.forEach(function (t) { t.setAttribute("aria-pressed", String(t.getAttribute("data-tab") === key)); });
  }
  tabs.forEach(function (t) { t.addEventListener("click", function () { show(t.getAttribute("data-tab")); }); });
  if (tabs.length) show(tabs[0].getAttribute("data-tab"));

  // things slide in as they reach the screen
  var seen = new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); } });
  }, { threshold: 0.12 });
  all(".reveal").forEach(function (el) { seen.observe(el); });

  // numbers count up
  var count = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      if (!e.isIntersecting) return;
      count.unobserve(e.target);
      var el = e.target, end = Number(el.getAttribute("data-count")), start = null;
      if (still) return;
      requestAnimationFrame(function step(t) {
        if (start === null) start = t;
        var k = Math.min(1, (t - start) / 1200);
        el.textContent = String(Math.round(end * k));
        if (k < 1) requestAnimationFrame(step);
      });
    });
  }, { threshold: 0.6 });
  all("[data-count]").forEach(function (el) { count.observe(el); });

  // progress bar, header, parallax and the timeline line follow the scroll
  var bar = document.querySelector(".bar"), nav = document.querySelector(".nav"), line = document.querySelector(".line i"), timeline = document.querySelector(".timeline");
  var drift = all("[data-speed]"), waiting = false;
  function paint() {
    waiting = false;
    var y = window.scrollY, h = root.scrollHeight - window.innerHeight;
    bar.style.transform = "scaleX(" + (h > 0 ? y / h : 0) + ")";
    nav.classList.toggle("solid", y > 40);
    var r = timeline.getBoundingClientRect();
    line.style.transform = "scaleY(" + (still ? 1 : Math.max(0, Math.min(1, (window.innerHeight * 0.75 - r.top) / r.height))) + ")";
    if (!still && y < window.innerHeight * 1.2) drift.forEach(function (el) { el.style.translate = "0 " + y * Number(el.getAttribute("data-speed")) + "px"; });
  }
  window.addEventListener("scroll", function () { if (!waiting) { waiting = true; requestAnimationFrame(paint); } }, { passive: true });
  window.addEventListener("resize", paint);
  paint();
})();
