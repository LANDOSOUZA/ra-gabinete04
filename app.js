import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const $ = (id) => document.getElementById(id);
const ALVO = "assets/alvo.mind";
const MODELO = "assets/gabinete.glb";
const DADOS = "assets/pecas.json";

let dados, pecas = [], porId = {};
let renderer, scene, camera, mindar = null, controls = null;
let ancora, suave, pivo, modelo, setas, anel;
let modo = "montado";          // montado | explodido | guiado
let selecionada = null;
let passo = 0, tPasso = 0;     // passo da montagem guiada e tempo desde que começou
let rastreando = false, demo = false;
const relogio = new THREE.Clock();
const ray = new THREE.Raycaster();

/* ---------- dados e modelo ---------- */
async function carregarTudo() {
  if (pecas.length) return; // já carregado: evita duplicar peças e rótulos
  dados = await (await fetch(DADOS + "?t=" + Date.now(), { cache: "no-store" })).json();
  $("titulo").textContent = dados.titulo;
  $("subtitulo").textContent = dados.subtitulo || "";
  const gltf = await new GLTFLoader().loadAsync(MODELO);
  modelo = gltf.scene;
  modelo.updateMatrixWorld(true);

  for (const d of dados.pecas) {
    const no = modelo.getObjectByName(d.id);
    if (!no) { console.warn("Peça não encontrada no modelo:", d.id); continue; }
    no.traverse((o) => { if (o.isMesh) o.material = o.material.clone(); });
    const caixa = new THREE.Box3().setFromObject(no);
    const pontos = [];
    no.traverse((o) => {
      if (!o.isMesh || !o.geometry.attributes.position) return;
      const pos = o.geometry.attributes.position, passo = Math.max(1, Math.floor(pos.count / 700));
      for (let i = 0; i < pos.count; i += passo) pontos.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
    });
    const p = { d, no, base: no.position.clone(), caixa, pontos, centro: caixa.getCenter(new THREE.Vector3()), off: 0, alvoOff: 0 };
    p.rotulo = criarRotulo(p);
    pecas.push(p); porId[d.id] = p;
  }
  pecas.sort((a, b) => a.d.ordemMontagem - b.d.ordemMontagem);
  $("passo").textContent = "1/" + pecas.length;
}

function criarRotulo(p) {
  const cor = p.d.cor || "#ffffff";
  const num = p.d.ordemMontagem;
  const el = document.createElement("div");
  el.className = "rotulo oculto";
  el.style.setProperty("--c", cor);
  el.textContent = num + ". " + p.d.nome; // número + nome: identifica a peça sem depender de cor
  el.addEventListener("click", () => selecionar(p.d.id));
  $("rotulos").appendChild(el);
  const ns = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs) => { const e = document.createElementNS(ns, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); $("linhas").appendChild(e); return e; };
  p.halo = mk("line", { stroke: "#000", "stroke-width": "7", "stroke-linecap": "round" });   // contorno escuro
  p.linha = mk("line", { stroke: "#fff", "stroke-width": "3.5", "stroke-linecap": "round" }); // linha branca grossa
  p.ponto = mk("circle", { r: "13", fill: cor, stroke: "#000", "stroke-width": "3" });
  p.numero = mk("text", { "text-anchor": "middle", "dominant-baseline": "central", fill: "#000", "font-size": "15", "font-weight": "800", "font-family": "system-ui, sans-serif" });
  p.numero.textContent = num;
  return el;
}

/* ---------- cena ---------- */
function montarCena(r, s, c) {
  renderer = r; scene = s; camera = c;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const sol = new THREE.DirectionalLight(0xffffff, 1.4);
  sol.position.set(1, 2, 1.5);
  scene.add(sol, new THREE.AmbientLight(0xffffff, 0.8), new THREE.HemisphereLight(0xffffff, 0x445566, 0.6));

  pivo = new THREE.Group();
  pivo.add(modelo);
  criarSetaEAnel();
  pivo.add(setas, anel);
}

function criarSetaEAnel() {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd633, depthTest: false });
  const haste = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 16), mat);
  const ponta = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.07, 20), mat);
  haste.position.y = 0.075; ponta.position.y = 0.0; // ponta aponta para -Y (para baixo)
  ponta.rotation.x = Math.PI;
  setas = new THREE.Group(); setas.add(haste, ponta);
  setas.traverse((o) => (o.renderOrder = 20));
  setas.visible = false;
  anel = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.225, 48),
    new THREE.MeshBasicMaterial({ color: 0xff9f0a, side: THREE.DoubleSide, transparent: true, depthTest: false }));
  anel.rotation.x = -Math.PI / 2; anel.renderOrder = 19; anel.visible = false;
}

/* ---------- modos ---------- */
function definirModo(m) {
  modo = m;
  const guiado = m === "guiado";
  $("grupo-livre").classList.toggle("oculto", guiado);
  $("grupo-guiada").classList.toggle("oculto", !guiado);
  $("btn-explodir").textContent = m === "explodido" ? "Recolher" : "Explodir";
  if (guiado) { selecionada = null; irParaPasso(0); }
  else { selecionada = null; setas.visible = false; anel.visible = false; esconderAlerta(); }
  atualizarInfo();
}

function irParaPasso(i) {
  passo = Math.max(0, Math.min(pecas.length - 1, i));
  tPasso = 0;
  $("passo").textContent = `${passo + 1}/${pecas.length}`;
  const a = pecas[passo].d.alerta;
  if (a) mostrarAlerta(a.nivel, a.texto); else esconderAlerta();
  atualizarInfo();
}

function selecionar(id) {
  if (modo !== "explodido") return;
  selecionada = selecionada === id ? null : id;
  atualizarInfo();
}

function mostrarAlerta(nivel, texto) {
  const el = $("alerta"); el.className = nivel; el.textContent = texto;
}
function esconderAlerta() { $("alerta").className = "oculto"; }

function atualizarInfo() {
  const info = $("info"); const nome = $("info-nome"), txt = $("info-texto");
  info.classList.remove("oculto");
  if (modo === "guiado") {
    const p = pecas[passo];
    nome.textContent = `Passo ${passo + 1}: ${p.d.nome}`;
    txt.textContent = p.d.instrucao;
  } else if (modo === "explodido" && selecionada) {
    nome.textContent = porId[selecionada].d.nome;
    txt.textContent = porId[selecionada].d.descricao;
  } else {
    nome.textContent = dados.titulo;
    txt.textContent = dados.dicas[modo];
  }
  if (!rastreando && !demo) info.classList.add("oculto");
}

/* ---------- atualização por quadro ---------- */
const V = new THREE.Vector3();
const ease = (t) => 1 - Math.pow(1 - Math.min(1, t), 3);

function atualizar(dt) {
  tPasso += dt;
  const DURACAO = 2.0, ESPERA = 0.5;

  for (let i = 0; i < pecas.length; i++) {
    const p = pecas[i]; let visivel = true;
    if (modo === "montado") p.alvoOff = 0;
    else if (modo === "explodido") p.alvoOff = p.d.subida * (dados.fatorExplosao || 1.5);
    else {
      if (i < passo) { p.alvoOff = 0; p.off = 0; }
      else if (i === passo) {
        const h = p.d.subida + 0.3;
        p.off = h * (1 - ease((tPasso - ESPERA) / DURACAO));
        p.alvoOff = p.off;
      } else visivel = false;
    }
    if (modo !== "guiado") p.off += (p.alvoOff - p.off) * Math.min(1, dt * 5);
    p.no.visible = visivel;
    p.no.position.y = p.base.y + p.off;

    const sel = modo === "explodido" && selecionada === p.d.id;
    const pulso = modo === "guiado" && i === passo ? 0.22 + 0.12 * Math.sin(performance.now() / 400) : 0;
    p.no.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.material.emissive) return;
      o.material.emissive.setRGB(sel ? 0.45 : pulso, sel ? 0.38 : pulso * 0.7, 0);
    });
  }

  // seta e anel de alerta (montagem guiada)
  if (modo === "guiado") {
    const p = pecas[passo], a = p.d.alerta;
    const t = performance.now() / 1000;
    setas.visible = true;
    setas.position.set(p.centro.x, p.caixa.max.y + p.off + 0.11 + 0.012 * Math.sin(t * 2.5), p.centro.z);
    const alvoY = p.caixa.min.y;
    anel.visible = !!a;
    if (a) {
      anel.material.color.set(a.nivel === "perigo" ? 0xe5322d : 0xff9f0a);
      anel.position.set(p.centro.x, p.base.y + alvoY - 0.005, p.centro.z);
      const s = 1 + 0.04 * Math.sin(t * 3);
      anel.scale.set(s, s, s);
      anel.material.opacity = 0.75 + 0.25 * Math.sin(t * 3);
    }
  }

  atualizarRotulos();
}

function atualizarRotulos() {
  const mostrar = modo === "explodido" && (rastreando || demo);
  const L = innerWidth, A = innerHeight;
  const itens = [];
  for (const p of pecas) {
    p.rotulo.classList.toggle("oculto", !mostrar);
    for (const e of [p.halo, p.linha, p.ponto, p.numero]) e.style.display = mostrar ? "" : "none";
    if (!mostrar) continue;
    p.rotulo.classList.toggle("sel", selecionada === p.d.id);
    // borda direita REAL da peça na tela (vértices do modelo), para a bolinha ficar sobre a peça
    let minY = 1e9, maxY = -1e9, maxX = -1e9, minX = 1e9;
    const proj = [];
    for (const q of p.pontos) {
      V.set(q.x, q.y + p.off, q.z);
      pivo.localToWorld(V); V.project(camera);
      const sx = (V.x * 0.5 + 0.5) * L, sy = (-V.y * 0.5 + 0.5) * A;
      proj.push(sx, sy);
      if (sx > maxX) maxX = sx; if (sx < minX) minX = sx;
      if (sy < minY) minY = sy; if (sy > maxY) maxY = sy;
    }
    // média dos pontos mais à direita (mantém a bolinha na borda, sem ficar no ar)
    const faixa = Math.max(4, (maxY - minY) * 0.03);
    let somaY = 0, n = 0;
    for (let k = 0; k < proj.length; k += 2) if (proj[k] >= maxX - faixa) { somaY += proj[k + 1]; n++; }
    const fina = (maxX - minX) < 90; // peça pequena na tela (CPU, RAM, SSD): bolinha fora da peça, no meio da altura
    const x = fina ? maxX + 18 : maxX - 3, y = fina || !n ? (minY + maxY) / 2 : somaY / n;
    itens.push({ p, x, y, lx: x + 40, ly: y });
  }
  if (!itens.length) return;
  // alinha os rótulos numa coluna e separa os que ficariam sobrepostos
  const coluna = Math.min(L - 150, Math.max(...itens.map((o) => o.lx)));
  const folga = 32;
  itens.sort((a, b) => a.ly - b.ly);
  for (let k = 1; k < itens.length; k++) if (itens[k].ly < itens[k - 1].ly + folga) itens[k].ly = itens[k - 1].ly + folga;
  const excesso = itens[itens.length - 1].ly - (A - 120);
  if (excesso > 0) for (const o of itens) o.ly -= excesso;
  for (const o of itens) {
    o.p.rotulo.style.left = coluna + "px"; o.p.rotulo.style.top = o.ly + "px";
    o.p.ponto.setAttribute("cx", o.x); o.p.ponto.setAttribute("cy", o.y);
    o.p.numero.setAttribute("x", o.x); o.p.numero.setAttribute("y", o.y + 1);
    for (const e of [o.p.halo, o.p.linha]) { e.setAttribute("x1", o.x); e.setAttribute("y1", o.y); e.setAttribute("x2", coluna); e.setAttribute("y2", o.ly); }
    o.p.linha.setAttribute("x1", o.x); o.p.linha.setAttribute("y1", o.y);
    o.p.linha.setAttribute("x2", coluna); o.p.linha.setAttribute("y2", o.ly);
  }
}

/* ---------- toque ---------- */
function aoTocar(ev) {
  if (ev.target.closest("button,.rotulo")) return;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
  const alvos = pecas.filter((p) => p.no.visible).map((p) => p.no);
  const hit = ray.intersectObjects(alvos, true)[0];
  if (!hit) { if (modo === "explodido") { selecionada = null; atualizarInfo(); } return; }
  let o = hit.object;
  while (o && !porId[o.name]) o = o.parent;
  if (!o) return;
  if (modo === "montado") definirModo("explodido");
  else selecionar(o.name);
}


/* ---------- suavização da pose (AR) ---------- */
const sp = new THREE.Vector3(), sq = new THREE.Quaternion(), ss = new THREE.Vector3();
let tinhaPose = false;
function suavizar() {
  const vis = ancora.group.visible;
  suave.visible = vis;
  if (!vis) { tinhaPose = false; return; }
  ancora.group.matrix.decompose(sp, sq, ss);
  if (!tinhaPose) { suave.position.copy(sp); suave.quaternion.copy(sq); suave.scale.copy(ss); tinhaPose = true; return; }
  const k = 0.1; // menor = mais estável, porém com mais atraso
  suave.position.lerp(sp, k); suave.quaternion.slerp(sq, k); suave.scale.lerp(ss, k);
}

/* ---------- inicialização ---------- */
let iniciando = false;
async function iniciarAR() {
  if (iniciando) return;
  iniciando = true;
  $("msg").textContent = "Abrindo a câmera…";
  try {
    await carregarTudo();
    // pede ao navegador uma resolução melhor da câmera (o padrão costuma ser 640x480, borrado)
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => {
      if (c && c.video) c = { ...c, video: { ...(c.video === true ? {} : c.video), width: { ideal: 1280 }, height: { ideal: 720 } } };
      return gum(c);
    };
    const { MindARThree } = await import("./libs/mindar/mindar-image-three.prod.js");
    mindar = new MindARThree({ container: $("cena"), imageTargetSrc: ALVO, uiLoading: "no", uiScanning: "no", uiError: "no", filterMinCF: 0.0001, filterBeta: 10 });
    montarCena(mindar.renderer, mindar.scene, mindar.camera);
    ancora = mindar.addAnchor(0);
    // plano do alvo = XY, +Z para o observador; largura do alvo = 1 unidade
    pivo.rotation.x = ((dados.anguloAR || 50) * Math.PI) / 180; pivo.scale.setScalar(0.9); pivo.position.y = -0.08; // 90° = de pé sobre o alvo; menos que isso inclina para trás
    // suavização extra da pose para reduzir o tremor do rastreamento
    suave = new THREE.Group(); suave.matrixAutoUpdate = true; scene.add(suave); suave.add(pivo);
    ancora.onTargetFound = () => {  rastreando = true; $("perdido").classList.add("oculto"); atualizarInfo(); };
    ancora.onTargetLost = () => { rastreando = false; $("perdido").classList.remove("oculto"); $("info").classList.add("oculto"); };
    await mindar.start();
    $("inicio").classList.add("oculto");
    mostrarInterface(); $("perdido").classList.remove("oculto");
    renderer.setAnimationLoop(() => { suavizar(); atualizar(Math.min(relogio.getDelta(), 0.1)); renderer.render(scene, camera); });
  } catch (e) {
    console.error(e); iniciando = false;
    $("msg").textContent = "Não foi possível abrir a câmera (" + (e.message || e) + "). Use HTTPS e permita o acesso, ou toque em “Ver sem câmera”.";
  }
}

async function iniciarDemo() {
  if (iniciando) return;
  iniciando = true; demo = true;
  try { if (!modelo) await carregarTudo(); } catch (e) { $("msg").textContent = "Erro ao carregar: " + e.message; return; }
  const r = new THREE.WebGLRenderer({ antialias: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.setSize(innerWidth, innerHeight);
  $("cena").appendChild(r.domElement);
  const s = new THREE.Scene(); s.background = new THREE.Color(0x1a2233);
  const c = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 50);
  c.position.set(1.0, 0.85, 1.25);
  montarCena(r, s, c); s.add(pivo);
  controls = new OrbitControls(c, r.domElement); controls.target.set(0, 0.35, 0); controls.update();
  // sobe o modelo ~6% da altura da tela (cerca de 1 cm)
  const ajustar = () => { r.setSize(innerWidth, innerHeight); c.aspect = innerWidth / innerHeight; c.setViewOffset(innerWidth, innerHeight, 0, innerHeight * 0.06, innerWidth, innerHeight); c.updateProjectionMatrix(); };
  ajustar(); addEventListener("resize", ajustar);
  $("inicio").classList.add("oculto"); mostrarInterface();
  r.setAnimationLoop(() => { atualizar(Math.min(relogio.getDelta(), 0.1)); controls.update(); r.render(s, c); });
}

function mostrarInterface() {
  $("topo").classList.remove("oculto"); $("barra").classList.remove("oculto");
  addEventListener("pointerup", aoTocar);
  atualizarInfo();
}

$("btn-camera").onclick = iniciarAR;
$("btn-demo").onclick = iniciarDemo;
$("btn-explodir").onclick = () => definirModo(modo === "explodido" ? "montado" : "explodido");
$("btn-guiada").onclick = () => definirModo("guiado");
$("btn-sair").onclick = () => definirModo("montado");
$("btn-ant").onclick = () => irParaPasso(passo - 1);
$("btn-prox").onclick = () => (passo < pecas.length - 1 ? irParaPasso(passo + 1) : definirModo("montado"));
$("btn-rep").onclick = () => irParaPasso(passo);
