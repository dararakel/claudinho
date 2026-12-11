(() => {
  // Versão do app: aparece sempre no canto da tela. Atualize a cada mudança.
  const CLAUDINHO_VERSAO = 'v2026.12.11-1545';
  (() => {
    const mostrar = () => {
      if (document.getElementById('versaoClaudinho')) return;
      const el = document.createElement('div');
      el.id = 'versaoClaudinho';
      el.textContent = CLAUDINHO_VERSAO;
      el.style.cssText = 'position:fixed;left:8px;bottom:calc(6px + env(safe-area-inset-bottom));z-index:99999;font:11px/1.2 ui-monospace,Menlo,monospace;color:rgba(255,255,255,.45);pointer-events:none;';
      document.body.appendChild(el);
    };
    if (document.body) mostrar(); else document.addEventListener('DOMContentLoaded', mostrar);
  })();
  const SESSION_ID = 'claudinho-' + Math.random().toString(36).slice(2, 8);
  const IS_STATIC_HOST = !['localhost', '127.0.0.1'].includes(window.location.hostname);
  // Memória das conversas (fica guardada no aparelho, sobrevive a fechar o app)
  const HIST_KEY = 'claudinho_historico';
  const MEM_KEY = 'claudinho_memoria';
  const HIST_MAX = 40;
  const staticHistory = (() => {
    try {
      const h = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
      return Array.isArray(h) ? h.filter((m) => m && m.role && typeof m.content === 'string').slice(-HIST_MAX) : [];
    } catch (_) { return []; }
  })();
  let memoriaLonga = (() => { try { return localStorage.getItem(MEM_KEY) || ''; } catch (_) { return ''; } })();
  let trocasDesdeResumo = Number((() => { try { return localStorage.getItem('claudinho_trocas') || '0'; } catch (_) { return '0'; } })()) || 0;
  let resumindoMemoria = false;

  function salvarHistorico(semNuvem) {
    try {
      localStorage.setItem(HIST_KEY, JSON.stringify(staticHistory.slice(-HIST_MAX)));
      localStorage.setItem('claudinho_trocas', String(trocasDesdeResumo));
      localStorage.setItem('claudinho_hist_ts', String(Date.now()));
    } catch (_) {}
    if (!semNuvem) agendarNuvem();
  }

  // ===== Memória na nuvem (Supabase do projeto motora) =====
  // Só quem tem a "chave da memória" lê/grava. Use a mesma chave em outro aparelho para ter a mesma memória.
  const SUPA_URL = 'https://epswrtcwszhbapaxdpzz.supabase.co';
  const SUPA_KEY = 'sb_publishable__oIByVcuA-IHdsxR9rgY9Q_Iersnb3R';
  function chaveMemoria() {
    let k = '';
    try { k = (localStorage.getItem('claudinho_nuvem_chave') || '').trim(); } catch (_) {}
    if (k.length < 16) {
      const bytes = new Uint8Array(18);
      crypto.getRandomValues(bytes);
      k = 'claudinho-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem('claudinho_nuvem_chave', k); } catch (_) {}
    }
    return k;
  }
  async function rpcSupabase(funcao, corpo) {
    const r = await fetch(`${SUPA_URL}/rest/v1/rpc/${funcao}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` },
      body: JSON.stringify(corpo),
    });
    if (!r.ok) throw new Error('Supabase HTTP ' + r.status);
    const txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  }
  let timerNuvem = null;
  function agendarNuvem() {
    if (timerNuvem) clearTimeout(timerNuvem);
    timerNuvem = setTimeout(salvarNaNuvem, 1500);
  }
  async function salvarNaNuvem() {
    timerNuvem = null;
    try {
      await rpcSupabase('claudinho_salvar', { p_chave: chaveMemoria(), p_historico: staticHistory.slice(-HIST_MAX), p_memoria: memoriaLonga || '' });
      logSerial('NUVEM', 'Memória salva no Supabase.', 'sys');
    } catch (err) {
      logSerial('NUVEM', `Não consegui salvar a memória na nuvem (${err.message}).`, 'warn');
    }
  }
  async function carregarDaNuvem() {
    try {
      const d = await rpcSupabase('claudinho_ler', { p_chave: chaveMemoria() });
      if (!d) return;
      const tsNuvem = d.atualizado_em ? Date.parse(d.atualizado_em) : 0;
      const tsLocal = Number(localStorage.getItem('claudinho_hist_ts') || '0') || 0;
      const temNaNuvem = (Array.isArray(d.historico) && d.historico.length) || d.memoria;
      if (temNaNuvem && tsNuvem >= tsLocal) {
        staticHistory.length = 0;
        (d.historico || []).filter((m) => m && m.role && typeof m.content === 'string').slice(-HIST_MAX).forEach((m) => staticHistory.push(m));
        memoriaLonga = d.memoria || '';
        try { localStorage.setItem(MEM_KEY, memoriaLonga); } catch (_) {}
        salvarHistorico(true);
        logSerial('NUVEM', `Memória carregada do Supabase (${staticHistory.length} mensagens).`, 'info');
      } else if (staticHistory.length || memoriaLonga) {
        salvarNaNuvem();
      }
    } catch (err) {
      logSerial('NUVEM', `Sem acesso à memória na nuvem agora (${err.message}); usando a do aparelho.`, 'warn');
    }
  }

  // Modelos que "pensam" antes (gpt-oss, qwen3) gastam os tokens pensando e voltam vazios: pensar pouco
  function opcoesGroq(modelo) {
    const m = String(modelo || '');
    if (/gpt-oss/i.test(m)) return { reasoning_effort: 'low' };
    if (/qwen3/i.test(m)) return { reasoning_effort: 'none' };
    return {};
  }

  // Antigravity e Claude às vezes respondem em inglês: o Claudinho traduz antes de mostrar/falar
  function pareceIngles(t) {
    const p = String(t || '').toLowerCase().match(/[a-zà-ú']+/g) || [];
    if (p.length < 4) return false;
    const en = new Set(['the','and','is','are','was','were','to','of','in','it','this','that','with','for','you','i','have','has','be','not','on','created','updated','file','files','done','successfully','will','can','now','your','i\'ve','here','changes','added','fixed','running','error']);
    const pt = new Set(['o','a','os','as','de','do','da','que','e','é','em','um','uma','para','com','não','foi','está','arquivo','pronto','você','cê','uai']);
    let ne = 0, np = 0;
    for (const w of p) { if (en.has(w)) ne++; if (pt.has(w)) np++; }
    return ne >= 3 && ne > np * 1.5;
  }
  async function traduzirSeIngles(texto, forcar) {
    if (!forcar && !pareceIngles(texto)) return texto;
    try {
      const pt = await perguntarIA([
        { role: 'system', content: 'Traduza para português do Brasil, de forma natural e curta. Responda só com a tradução, sem comentários. Mantenha nomes de arquivos, comandos e códigos como estão.' },
        { role: 'user', content: String(texto) },
      ], 500);
      const limpo = String(pt || '').trim();
      if (limpo) { logSerial('TRADUÇÃO', 'Resposta em inglês traduzida para português.', 'sys'); return limpo; }
    } catch (err) {
      logSerial('TRADUÇÃO', `Não consegui traduzir agora (${err.message}).`, 'warn');
    }
    return texto;
  }

  async function perguntarIA(messages, maxTokens) {
    const chave = (localStorage.getItem('muse_api_key_groq') || '').trim();
    if (chave) {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` },
        body: JSON.stringify({ model: cachedStaticGroqModel || 'openai/gpt-oss-120b', messages, temperature: 0.2, max_tokens: maxTokens + 300, ...opcoesGroq(cachedStaticGroqModel || 'openai/gpt-oss-120b') }),
      });
      if (!r.ok) throw new Error('Groq HTTP ' + r.status);
      const d = await r.json();
      return d?.choices?.[0]?.message?.content || '';
    }
    const r = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openai', messages, temperature: 0.2, max_tokens: maxTokens }),
    });
    if (!r.ok) throw new Error('Pollinations HTTP ' + r.status);
    const d = await r.json();
    return d?.choices?.[0]?.message?.content || '';
  }

  // De tempos em tempos, guarda o que importa das conversas num resumo que nunca se perde
  async function atualizarMemoriaLonga() {
    if (resumindoMemoria) return;
    if (!(localStorage.getItem('muse_api_key_groq') || '').trim()) return; // sem Groq, não gasta a vez da IA grátis
    resumindoMemoria = true;
    try {
      const conversa = staticHistory.slice(-16).map((m) => (m.role === 'user' ? 'Pessoa: ' : 'Claudinho: ') + m.content).join('\n');
      const novo = await perguntarIA([
        { role: 'system', content: 'Você mantém as anotações de memória do Claudinho, assistente da casa. Junte as anotações antigas com o que há de novo na conversa. Guarde só fatos duradouros sobre a Dara, a família e a casa: nomes, preferências, combinados, aparelhos, datas importantes. NÃO guarde: pendências, tarefas, pedidos já feitos ou esperando confirmação, filmes/coisas pedidas uma vez, e nada sobre limitações ou o que o Claudinho não consegue fazer. Se uma anotação antiga for desse tipo, apague. Descarte conversa fiada. Responda só com as anotações em português, em frases curtas separadas por " | ", no máximo 1500 caracteres.' },
        { role: 'user', content: `Anotações antigas:\n${memoriaLonga || '(nenhuma)'}\n\nConversa recente:\n${conversa}` },
      ], 600);
      const limpo = String(novo || '').replace(/\s+/g, ' ').trim().slice(0, 1800);
      if (limpo) {
        memoriaLonga = limpo;
        localStorage.setItem(MEM_KEY, memoriaLonga);
        trocasDesdeResumo = 0;
        salvarHistorico();
        logSerial('MEMÓRIA', 'Anotações de memória atualizadas.', 'sys');
      }
    } catch (err) {
      logSerial('MEMÓRIA', `Não consegui atualizar a memória agora (${err.message}).`, 'warn');
    } finally {
      resumindoMemoria = false;
    }
  }
  let cachedStaticGroqModel = null;

  // Register PWA Service Worker & auto-reload when a new version activates
  if ('serviceWorker' in navigator) {
    let reloadedForSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloadedForSw) {
        reloadedForSw = true;
        window.location.reload();
      }
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js?v=5').then((reg) => reg.update().catch(() => {})).catch(() => {});
    });
  }

  // Screen Wake Lock (keeps J7 Prime / phone screen awake while Claudinho is active)
  let wakeLock = null;
  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (_) {}
  }

  // Fullscreen Pure-Black Eyes Mode + Top-Right Gear Drawer (Default on PWA / GitHub Pages / Mobile!)
  const btnFullscreenEyes = document.getElementById('btnFullscreenEyes');
  const btnGearToggle = document.getElementById('btnGearToggle');
  const isStandalonePWA =
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const isMobileScreen = window.innerWidth <= 820;

  let eyesOnlyMode = false;

  function setEyesFullscreen(enable, triggerNativeFs = false) {
    eyesOnlyMode = enable;
    document.body.classList.toggle('eyes-fullscreen', enable);
    document.body.classList.toggle('pwa-settings-open', !enable && (IS_STATIC_HOST || isStandalonePWA || isMobileScreen));

    if (btnGearToggle) {
      const showGear = enable || IS_STATIC_HOST || isStandalonePWA || isMobileScreen;
      btnGearToggle.classList.toggle('hidden', !showGear);
      btnGearToggle.innerHTML = enable ? '&#9881;' : '&times;';
      btnGearToggle.title = enable ? 'Abrir configurações e informações' : 'Voltar para tela limpa (só olhinhos)';
    }
    if (typeof atualizarBotaoPrintTopo === 'function') atualizarBotaoPrintTopo();

    if (enable) {
      requestWakeLock();
      if (triggerNativeFs && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } else if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  if (btnFullscreenEyes) btnFullscreenEyes.addEventListener('click', () => setEyesFullscreen(true, true));
  if (btnGearToggle) {
    btnGearToggle.addEventListener('click', () => {
      setEyesFullscreen(!eyesOnlyMode, false);
    });
  }

  // On PWA / GitHub Pages / Mobile, start directly with ONLY the 2 eyes + top-right gear!
  if (IS_STATIC_HOST || isStandalonePWA || isMobileScreen) {
    setEyesFullscreen(true, false);
  }

  // DOM Elements
  const amoledScreen = document.getElementById('amoledScreen');
  const rgbHalo = document.getElementById('rgbHalo');
  const headerLedDot = document.getElementById('headerLedDot');
  const amoledClock = document.getElementById('amoledClock');
  const sleepClock = document.getElementById('sleepClock');
  const sleepOverlay = document.getElementById('sleepOverlay');
  const wifiChip = document.getElementById('wifiChip');
  const batChip = document.getElementById('batChip');
  const statePill = document.getElementById('statePill');
  const heardLine = document.getElementById('heardLine');
  const replyLine = document.getElementById('replyLine');
  const timerPill = document.getElementById('timerPill');
  const timerLabel = document.getElementById('timerLabel');
  const timerCountdown = document.getElementById('timerCountdown');
  const orbCanvas = document.getElementById('orbCanvas');
  const ctx = orbCanvas.getContext('2d');

  const btnStartAlwaysOn = document.getElementById('btnStartAlwaysOn');
  const btnStartLabel = document.getElementById('btnStartLabel');
  const btnResetMem = document.getElementById('btnResetMem');
  const btnHwPwr = document.getElementById('btnHwPwr');
  const btnHwBoot = document.getElementById('btnHwBoot');
  const orbTapZone = document.getElementById('orbTapZone');

  const touchMic = document.getElementById('touchMic');
  const touchMode = document.getElementById('touchMode');
  const touchTts = document.getElementById('touchTts');
  const listenBadge = document.getElementById('listenBadge');
  const micNote = document.getElementById('micNote');
  const vuFill = document.getElementById('vuFill');

  const textChatForm = document.getElementById('textChatForm');
  const textInput = document.getElementById('textInput');
  const serialOutput = document.getElementById('serialOutput');
  const btnClearSerial = document.getElementById('btnClearSerial');

  const brightnessSlider = document.getElementById('brightnessSlider');
  const brightnessVal = document.getElementById('brightnessVal');
  const ledColorPicker = document.getElementById('ledColorPicker');
  const ledHexVal = document.getElementById('ledHexVal');
  const psramVal = document.getElementById('psramVal');
  const heapVal = document.getElementById('heapVal');
  const uptimeLabel = document.getElementById('uptimeLabel');

  const aiProvider = document.getElementById('aiProvider');
  const aiApiKey = document.getElementById('aiApiKey');
  const voiceSelect = document.getElementById('voiceSelect');
  const aiKeyHelp = document.getElementById('aiKeyHelp');
  const providerStatus = document.getElementById('providerStatus');

  // Kaggle Notebook DOM & Persistence
  const kaggleUser = document.getElementById('kaggleUser');
  const kaggleKey = document.getElementById('kaggleKey');
  const kaggleSlug = document.getElementById('kaggleSlug');
  const kaggleStatus = document.getElementById('kaggleStatus');
  const kaggleJsonFile = document.getElementById('kaggleJsonFile');
  const btnKaggleStatus = document.getElementById('btnKaggleStatus');
  const btnKagglePull = document.getElementById('btnKagglePull');
  const btnKaggleOutput = document.getElementById('btnKaggleOutput');
  const btnKaggleRun = document.getElementById('btnKaggleRun');

  // Authorized Password Spelling DOM
  const chkAllowPassword = document.getElementById('chkAllowPassword');
  const btnPasswordMode = document.getElementById('btnPasswordMode');
  const pwMaskDisplay = document.getElementById('pwMaskDisplay');
  let passwordMode = false;
  let passwordTypedCount = 0;

  if (chkAllowPassword) {
    chkAllowPassword.checked = localStorage.getItem('claudinho_allow_pw') === '1';
    chkAllowPassword.addEventListener('change', () => {
      localStorage.setItem('claudinho_allow_pw', chkAllowPassword.checked ? '1' : '0');
      if (!chkAllowPassword.checked && passwordMode) setPasswordMode(false);
      logSerial('SECURITY', chkAllowPassword.checked ? 'Digitação de senhas AUTORIZADA pelo usuário.' : 'Digitação de senhas desativada.', 'warn');
    });
  }

  function updatePasswordUI() {
    if (btnPasswordMode) {
      btnPasswordMode.textContent = passwordMode ? 'Modo Digitar Senha: ATIVO (Parar)' : 'Modo Digitar Senha: OFF';
      btnPasswordMode.classList.toggle('pw-active', passwordMode);
    }
    if (pwMaskDisplay) {
      pwMaskDisplay.textContent = passwordMode
        ? `${'•'.repeat(Math.min(20, passwordTypedCount))} (${passwordTypedCount})`
        : '';
    }
    if (passwordMode) {
      statePill.textContent = 'MODO SENHA (SOLETRAR)';
    }
  }

  function setPasswordMode(active, announce = true) {
    if (active && (!chkAllowPassword || !chkAllowPassword.checked)) {
      heardLine.textContent = 'Marque "Autorizar digitar senhas" primeiro!';
      replyLine.textContent = 'Para sua segurança, marque a caixa de autorização no painel antes de soletrar senhas.';
      if (announce) speakText('Para sua segurança, marque a caixa de autorização de senhas no painel primeiro.');
      return false;
    }
    passwordMode = active;
    if (active) {
      passwordTypedCount = 0;
      inConversation = true;
      if (screenSleeping) setScreenSleep(false);
      logSerial('SECURITY', 'Modo Soletrar Senha ATIVADO (caracteres mascarados, nunca enviados à IA).', 'warn');
      heardLine.textContent = 'Soletrando senha (mascarado)...';
      replyLine.textContent = 'Clique no campo da senha e soletre letra por letra. Diga "confirmar senha" ou "parar senha" ao terminar.';
      if (announce) speakText('Modo senha ativado. Clique no campo e soletre letra por letra.');
    } else {
      logSerial('SECURITY', `Modo Soletrar Senha encerrado (${passwordTypedCount} caracteres digitados).`, 'sys');
      setUIState(alwaysListening ? 'listening' : 'idle');
    }
    updatePasswordUI();
    return true;
  }

  if (btnPasswordMode) {
    btnPasswordMode.addEventListener('click', () => setPasswordMode(!passwordMode));
  }

  const PT_SPELL_MAP = {
    a: 'a', á: 'a',
    b: 'b', bê: 'b', be: 'b',
    c: 'c', cê: 'c', ce: 'c',
    d: 'd', dê: 'd', de: 'd',
    e: 'e', é: 'e', ê: 'e',
    f: 'f', efe: 'f', éfe: 'f',
    g: 'g', gê: 'g', ge: 'g',
    h: 'h', agá: 'h', aga: 'h',
    i: 'i', í: 'i',
    j: 'j', jota: 'j',
    k: 'k', ká: 'k', ka: 'k', cá: 'k', ca: 'k',
    l: 'l', ele: 'l', éle: 'l',
    m: 'm', eme: 'm', ême: 'm',
    n: 'n', ene: 'n', êne: 'n',
    o: 'o', ó: 'o', ô: 'o',
    p: 'p', pê: 'p', pe: 'p',
    q: 'q', quê: 'q', que: 'q',
    r: 'r', erre: 'r', érre: 'r',
    s: 's', esse: 's', ésse: 's',
    t: 't', tê: 't', te: 't',
    u: 'u', ú: 'u',
    v: 'v', vê: 'v', ve: 'v',
    w: 'w', dáblio: 'w', dablio: 'w', double: 'w',
    x: 'x', xis: 'x', xiz: 'x',
    y: 'y', ípsilon: 'y', ipsilon: 'y', ypsilon: 'y',
    z: 'z', zê: 'z', ze: 'z',
    zero: '0', um: '1', uma: '1', dois: '2', duas: '2', três: '3', tres: '3',
    quatro: '4', cinco: '5', seis: '6', meia: '6', sete: '7', oito: '8', nove: '9',
    arroba: '@', ponto: '.', traço: '-', traco: '-', hífen: '-', hifen: '-', menos: '-',
    underline: '_', sublinhado: '_', exclamação: '!', exclamacao: '!',
    interrogação: '?', interrogacao: '?', hashtag: '#', cerquilha: '#',
    cifrão: '$', cifrao: '$', porcento: '%', asterisco: '*', mais: '+', igual: '=',
    barra: '/', espaço: ' ', espaco: ' ',
  };

  async function typeOneKey({ text = '', special = '' }) {
    const res = await fetch('/api/type-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authorized: Boolean(chkAllowPassword && chkAllowPassword.checked),
        text,
        special,
      }),
    });
    return res.ok;
  }

  async function handlePasswordSpelling(rawSpoken) {
    const lower = rawSpoken.toLowerCase().trim();

    if (/\b(parar\s+senha|cancelar\s+senha|sair\s+do\s+modo\s+senha|fechar\s+senha)\b/i.test(lower)) {
      setPasswordMode(false, false);
      replyLine.textContent = 'Modo senha encerrado.';
      speakText('Modo senha encerrado.');
      return;
    }

    if (/\b(confirmar\s+senha|enviar\s+senha|dar\s+enter|apertar\s+enter|enter|pronto)\b/i.test(lower)) {
      await typeOneKey({ special: 'ENTER' });
      playChime(880, 0.12);
      setPasswordMode(false, false);
      replyLine.textContent = 'Senha confirmada com Enter!';
      speakText('Senha confirmada.');
      return;
    }

    if (/\b(apagar|apaga|backspace|voltar|corrige)\b/i.test(lower)) {
      const ok = await typeOneKey({ special: 'BACKSPACE' });
      if (ok && passwordTypedCount > 0) passwordTypedCount--;
      playChime(390, 0.08);
      updatePasswordUI();
      logSerial('SECURITY', '1 caractere apagado (BACKSPACE).', 'sys');
      return;
    }

    // Parse spoken tokens into characters letter-by-letter
    const cleaned = lower
      .replace(/jogo\s+da\s+velha/g, 'hashtag')
      .replace(/ponto\s+de\s+exclama[cç][aã]o/g, 'exclamação')
      .replace(/ponto\s+de\s+interroga[cç][aã]o/g, 'interrogação')
      .replace(/letra\s+/g, '')
      .replace(/n[uú]mero\s+/g, '')
      .replace(/[,;]/g, ' ');

    const tokens = cleaned.split(/\s+/).filter(Boolean);
    const charsToType = [];
    let nextUpper = false;

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (/^mai[uú]scul[ao]$/.test(tok)) {
        if (charsToType.length > 0 && i === tokens.length - 1) {
          // e.g. "a maiúsculo"
          charsToType[charsToType.length - 1] = charsToType[charsToType.length - 1].toUpperCase();
        } else {
          nextUpper = true;
        }
        continue;
      }
      if (/^min[uú]scul[ao]$/.test(tok)) {
        nextUpper = false;
        continue;
      }
      if (PT_SPELL_MAP[tok]) {
        const ch = nextUpper ? PT_SPELL_MAP[tok].toUpperCase() : PT_SPELL_MAP[tok];
        charsToType.push(ch);
        nextUpper = false;
      } else if (/^[a-z0-9]$/.test(tok)) {
        const ch = nextUpper ? tok.toUpperCase() : tok;
        charsToType.push(ch);
        nextUpper = false;
      } else if (/^\d+$/.test(tok)) {
        for (const d of tok) charsToType.push(d);
        nextUpper = false;
      }
    }

    if (charsToType.length === 0) {
      logSerial('SECURITY', 'Nenhuma letra reconhecida na soletração (tente soletrar mais devagar).', 'warn');
      return;
    }

    for (const ch of charsToType) {
      const ok = await typeOneKey({ text: ch });
      if (ok) {
        passwordTypedCount++;
        playChime(680, 0.05);
      }
    }
    updatePasswordUI();
    heardLine.textContent = `Digitado: ${'•'.repeat(Math.min(20, passwordTypedCount))}`;
    logSerial('SECURITY', `${charsToType.length} caractere(s) digitado(s) no teclado (mascarado).`, 'info');
  }

  if (kaggleUser) kaggleUser.value = localStorage.getItem('claudinho_kaggle_user') || '';
  if (kaggleKey) kaggleKey.value = localStorage.getItem('claudinho_kaggle_key') || '';
  if (kaggleSlug) kaggleSlug.value = localStorage.getItem('claudinho_kaggle_slug') || '';

  function syncKaggleUI() {
    if (!kaggleStatus) return;
    const hasCreds = Boolean(kaggleUser?.value.trim() && kaggleKey?.value.trim());
    const hasSlug = Boolean(kaggleSlug?.value.trim());
    if (hasCreds && hasSlug) {
      kaggleStatus.textContent = 'Conectado (Pronto)';
      kaggleStatus.style.color = '#4ade80';
    } else if (hasCreds) {
      kaggleStatus.textContent = 'Chave OK (Cole o link)';
      kaggleStatus.style.color = '#fbbf24';
    } else {
      kaggleStatus.textContent = 'Desconectado';
      kaggleStatus.style.color = '';
    }
  }
  syncKaggleUI();

  [
    [kaggleUser, 'claudinho_kaggle_user'],
    [kaggleKey, 'claudinho_kaggle_key'],
    [kaggleSlug, 'claudinho_kaggle_slug'],
  ].forEach(([el, storageKey]) => {
    if (!el) return;
    el.addEventListener('input', () => {
      localStorage.setItem(storageKey, el.value.trim());
      syncKaggleUI();
    });
  });

  if (kaggleJsonFile) {
    kaggleJsonFile.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const txt = await file.text();
        const json = JSON.parse(txt);
        if (json.username && json.key) {
          kaggleUser.value = json.username;
          kaggleKey.value = json.key;
          localStorage.setItem('claudinho_kaggle_user', json.username);
          localStorage.setItem('claudinho_kaggle_key', json.key);
          syncKaggleUI();
          logSerial('KAGGLE', `kaggle.json importado para @${json.username}!`, 'info');
        } else {
          logSerial('KAGGLE', 'Arquivo JSON inválido (esperado username e key).', 'err');
        }
      } catch (err) {
        logSerial('KAGGLE', `Erro ao ler kaggle.json: ${err.message}`, 'err');
      }
      e.target.value = '';
    });
  }

  // Restore saved voice
  const savedVoice = localStorage.getItem('claudinho_voice');
  if (savedVoice && voiceSelect) voiceSelect.value = savedVoice;
  if (voiceSelect) {
    voiceSelect.addEventListener('change', () => {
      localStorage.setItem('claudinho_voice', voiceSelect.value);
      logSerial('ES8311', `Voz neural alterada para ${voiceSelect.value}`, 'sys');
    });
  }

  // Restore saved provider & free API key from localStorage
  const savedProvider = localStorage.getItem('muse_ai_provider');
  if (savedProvider) aiProvider.value = savedProvider;
  const savedKey = localStorage.getItem(`muse_api_key_${aiProvider.value}`) || '';
  aiApiKey.value = savedKey;

  function syncProviderUI() {
    const needsKey = aiProvider.value !== 'pollinations';
    aiApiKey.classList.toggle('hidden', !needsKey);
    if (aiKeyHelp) aiKeyHelp.classList.toggle('hidden', aiProvider.value !== 'groq');
    aiApiKey.value = localStorage.getItem(`muse_api_key_${aiProvider.value}`) || '';
    if (!needsKey) {
      providerStatus.textContent = 'Pollinations AI (Sem Chave)';
    } else if (aiApiKey.value.trim()) {
      providerStatus.textContent = `${aiProvider.value.toUpperCase()} Free (Chave OK)`;
    } else {
      providerStatus.textContent = `${aiProvider.value.toUpperCase()} Free (Cole a chave)`;
    }
  }
  syncProviderUI();

  // ===== Antigravity no PC (hub) — campos na engrenagem =====
  function criarCampoHub(id, placeholder, chave, tipo) {
    if (!aiApiKey || document.getElementById(id)) return;
    const inp = document.createElement('input');
    inp.id = id;
    inp.type = tipo;
    inp.placeholder = placeholder;
    inp.className = aiApiKey.className.replace('hidden', '').trim();
    inp.style.display = 'block';
    inp.style.marginTop = '6px';
    inp.autocomplete = 'off';
    inp.value = localStorage.getItem(chave) || '';
    inp.addEventListener('input', () => localStorage.setItem(chave, inp.value.trim()));
    const ref = document.getElementById('hubTokenInput') || document.getElementById('hubUrlInput') || aiApiKey;
    ref.insertAdjacentElement('afterend', inp);
  }
  criarCampoHub('hubUrlInput', 'Endereço do PC (Antigravity) — https://....trycloudflare.com', 'claudinho_hub_url', 'url');
  criarCampoHub('hubTokenInput', 'Token do PC (config.json do hub)', 'claudinho_hub_token', 'password');
  criarCampoHub('googleChaveInput', 'Chave do Google para as vozes do Google (fica só no PC)', 'claudinho_google_chave_tmp', 'password');
  chaveMemoria();
  criarCampoHub('memChaveInput', 'Chave da memória (use a mesma em outro aparelho)', 'claudinho_nuvem_chave', 'text');
  (() => {
    const campo = document.getElementById('memChaveInput');
    if (campo) campo.addEventListener('change', () => { if (campo.value.trim().length >= 16) carregarDaNuvem(); });
  })();
  carregarDaNuvem();

  // ===== Botão "Salvar" ao lado de cada chave =====
  function botaoSalvar(input, salvar) {
    if (!input || input.dataset.temSalvar) return;
    input.dataset.temSalvar = '1';
    const linha = document.createElement('div');
    linha.style.cssText = 'display:flex;gap:6px;align-items:center;width:100%;margin-top:6px;';
    input.parentNode.insertBefore(linha, input);
    linha.appendChild(input);
    input.style.flex = '1 1 auto';
    input.style.minWidth = '0';
    input.style.marginTop = '0';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary';
    btn.textContent = 'Salvar';
    btn.style.cssText = 'flex:0 0 auto;padding:8px 12px;white-space:nowrap;';
    const aviso = document.createElement('div');
    aviso.style.cssText = 'font-size:12px;margin:2px 0 4px;min-height:14px;';
    linha.insertAdjacentElement('afterend', aviso);
    btn.addEventListener('click', async () => {
      const valor = input.value.trim();
      input.value = valor;
      btn.disabled = true;
      aviso.style.color = '#94a3b8';
      aviso.textContent = 'Salvando...';
      try {
        const msg = await salvar(valor);
        aviso.style.color = '#4ade80';
        aviso.textContent = msg || 'Salvo ✓';
      } catch (err) {
        aviso.style.color = '#f87171';
        aviso.textContent = err.message || 'Não consegui salvar';
      } finally {
        btn.disabled = false;
      }
    });
    linha.appendChild(btn);
    // se o campo for escondido (ex.: IA sem chave), esconde a linha toda
    const ajustar = () => { const esc = input.classList.contains('hidden'); linha.style.display = esc ? 'none' : 'flex'; aviso.style.display = esc ? 'none' : ''; };
    new MutationObserver(ajustar).observe(input, { attributes: true, attributeFilter: ['class'] });
    ajustar();
  }

  // Chave da IA (Groq etc.): salva e testa na hora
  botaoSalvar(aiApiKey, async (valor) => {
    const prov = aiProvider ? aiProvider.value : 'groq';
    localStorage.setItem(`muse_api_key_${prov}`, valor);
    if (aiProvider) localStorage.setItem('muse_ai_provider', prov);
    cachedStaticGroqModel = null;
    if (typeof syncProviderUI === 'function') syncProviderUI();
    if (!valor) return 'Chave apagada ✓';
    if (prov === 'groq') {
      if (!valor.startsWith('gsk_')) throw new Error('Salva, mas chave do Groq deve começar com gsk_');
      const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${valor}` } });
      if (r.status === 401) throw new Error('Salva, mas o Groq recusou essa chave (inválida)');
      if (!r.ok) return 'Salvo ✓ (não deu para testar agora)';
      return 'Salvo ✓ — chave do Groq funcionando';
    }
    return 'Salvo ✓';
  });

  // Endereço e token do PC (hub do Antigravity / voz do PC)
  botaoSalvar(document.getElementById('hubUrlInput'), async (valor) => {
    const limpo = valor.replace(/\/+$/, '');
    if (limpo && !/^https:\/\//i.test(limpo)) throw new Error('O endereço precisa começar com https://');
    localStorage.setItem('claudinho_hub_url', limpo);
    if (typeof atualizarBotaoPrintTopo === 'function') atualizarBotaoPrintTopo();
    return limpo ? 'Salvo ✓' : 'Endereço apagado ✓';
  });
  botaoSalvar(document.getElementById('hubTokenInput'), async (valor) => {
    localStorage.setItem('claudinho_hub_token', valor);
    if (typeof atualizarBotaoPrintTopo === 'function') atualizarBotaoPrintTopo();
    const base = (localStorage.getItem('claudinho_hub_url') || '').replace(/\/+$/, '');
    if (!valor) return 'Token apagado ✓';
    if (!base) return 'Salvo ✓ (falta o endereço do PC)';
    try {
      const r = await fetch(base + '/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': valor }, body: JSON.stringify({ text: 'oi' }) });
      if (r.status === 401) throw new Error('Salvo, mas o PC recusou esse token');
      return r.ok ? 'Salvo ✓ — PC respondeu' : 'Salvo ✓ (PC respondeu com erro ' + r.status + ')';
    } catch (e) {
      if (/token/.test(e.message)) throw e;
      return 'Salvo ✓ (PC desligado ou túnel fechado agora)';
    }
  });

  // Chave do Google: vai direto para o PC (config.json do hub); não fica guardada no aparelho
  (() => {
    const g = document.getElementById('googleChaveInput');
    if (g) { g.value = ''; localStorage.removeItem('claudinho_google_chave_tmp'); g.addEventListener('input', () => localStorage.removeItem('claudinho_google_chave_tmp')); }
  })();
  botaoSalvar(document.getElementById('googleChaveInput'), async (valor) => {
    localStorage.removeItem('claudinho_google_chave_tmp');
    const base = (localStorage.getItem('claudinho_hub_url') || '').replace(/\/+$/, '');
    const token = localStorage.getItem('claudinho_hub_token') || '';
    if (!base || !token) throw new Error('Salve primeiro o endereço e o token do PC');
    const r = await fetch(base + '/api/google-chave', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': token }, body: JSON.stringify({ chave: valor }) });
    if (r.status === 401) throw new Error('O PC recusou o token');
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error('O PC não conseguiu salvar (' + (d.error || r.status) + ')');
    const campo = document.getElementById('googleChaveInput');
    if (campo) campo.value = '';
    if (!valor) return 'Chave do Google apagada do PC ✓';
    if (d.cloud && d.gemini) return 'Salvo no PC ✓ — vozes Google e Gemini funcionando';
    if (d.cloud) return 'Salvo no PC ✓ — vozes Google funcionando (Gemini: ' + String(d.erroGemini || 'indisponível').slice(0, 80) + ')';
    if (d.gemini) return 'Salvo no PC ✓ — vozes Gemini funcionando (Google Cloud: ' + String(d.erroCloud || 'indisponível').slice(0, 80) + ')';
    throw new Error('Salvo no PC, mas o Google recusou: ' + String(d.erroCloud || d.erroGemini || '').slice(0, 120));
  });

  // Chave da memória (Supabase): salva e carrega a memória dessa chave
  botaoSalvar(document.getElementById('memChaveInput'), async (valor) => {
    if (valor.length < 16) throw new Error('A chave da memória precisa ter pelo menos 16 caracteres');
    localStorage.setItem('claudinho_nuvem_chave', valor);
    await carregarDaNuvem();
    return 'Salvo ✓ — memória sincronizada';
  });

  // Endereço salvo da TV Box da casa (ADB na rede local)
  const TV_BOX_CONFIG = {
    name: 'TV Box (MALLAT MX9 / rk322x_box)',
    ip: '192.168.1.87',
    port: 5555,
    adbAddress: '192.168.1.87:5555',
    mac: '58-04-54-a6-7a-15',
    adbPath: 'C:\\Users\\User\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe',
  };

  function anexarContextoBox(task) {
    if (!/\b(?:tv\s*box|tvbox|box|adb|zuxo)\b/i.test(task)) return task;
    if (task.includes(TV_BOX_CONFIG.adbAddress)) return task;
    return `${task}\n\n[TV BOX SALVA NO CLAUDINHO]: Endereço ADB ${TV_BOX_CONFIG.adbAddress} (IP ${TV_BOX_CONFIG.ip}, MAC ${TV_BOX_CONFIG.mac}, modelo ${TV_BOX_CONFIG.name}). Binário ADB: ${TV_BOX_CONFIG.adbPath}. Atenção: a box aceita apenas 1 conexão ADB por vez; sempre desconecte (adb disconnect ${TV_BOX_CONFIG.adbAddress} e adb kill-server) ao terminar.`;
  }

  let isWorkingOnTask = false;
  let pendingAuthAction = null; // { task, target, createdAt }

  // Cada passo do Antigravity aparece na tela e, de tempos em tempos, o Claudinho fala o andamento
  let ultimoProgressoFalado = 0;
  let passoAgy = 0;
  async function avisarProgressoAgy(texto) {
    passoAgy++;
    let t = String(texto || '').trim();
    if (!t) return;
    const jaPortugues = /[ãõçáéíóúâêôà]/i.test(t) || /\b(de|do|da|que|para|com|não|uma|um|os|as|no|na)\b/i.test(t);
    t = await traduzirSeIngles(t, !jaPortugues);
    const linha = `Antigravity (passo ${passoAgy}): ${t}`;
    replyLine.textContent = linha;
    logSerial('AGY', linha, 'info');
    const agora = Date.now();
    if (!isSpeaking && agora - ultimoProgressoFalado > 20000) {
      ultimoProgressoFalado = agora;
      speakText(t);
    }
  }

  // ===== Caminhos aprendidos (atalhos guardados no PC) =====
  let atalhosAprendidos = [];
  async function carregarAtalhos() {
    const base = (localStorage.getItem('claudinho_hub_url') || '').trim().replace(/\/+$/, '');
    const token = (localStorage.getItem('claudinho_hub_token') || '').trim();
    if (!base || !token) return;
    try {
      const r = await fetch(base + '/api/atalhos', { headers: { 'X-Token': token }, cache: 'no-store' });
      if (r.ok) atalhosAprendidos = await r.json();
    } catch (_) {}
  }
  function atalhosParaPrompt() {
    if (!atalhosAprendidos.length) return 'nenhum ainda.';
    return 'quando o pedido for um destes, NÃO mande tarefa nova para o Antigravity: inclua no final [[CMD:{"action":"atalho","id":"<id>"}]] e avise que já sabe fazer. Lista: ' +
      atalhosAprendidos.map((a) => `id ${a.id} = "${a.nome}"`).join('; ') + '.';
  }
  async function resumirResultadoAtalho(saida) {
    try {
      const r = await perguntarIA([
        { role: 'system', content: 'Você é o Claudinho. Explique para a Dara, em português do Brasil, em 1 ou 2 frases curtas e naturais, o resultado destes comandos que você rodou no PC. Sem markdown.' },
        { role: 'user', content: String(saida).slice(-2500) },
      ], 200);
      return String(r || '').trim();
    } catch (_) { return ''; }
  }
  setTimeout(carregarAtalhos, 3000);

  // Vai buscando o andamento do job no PC até terminar; se a internet cair, continua tentando
  async function acompanharJobAgy(base, token, jobId, tratar) {
    let desde = 0;
    let falhas = 0;
    const inicio = Date.now();
    for (;;) {
      try {
        const r = await fetch(`${base}/api/job?id=${encodeURIComponent(jobId)}&desde=${desde}`, { headers: { 'X-Token': token }, cache: 'no-store' });
        if (r.status === 404) throw new Error('job-sumiu');
        if (r.status === 401) throw new Error('token');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = await r.json();
        for (const ev of d.eventos || []) { try { tratar(ev); } catch (_) {} }
        desde = d.total;
        falhas = 0;
        if (d.estado === 'pronto') return;
      } catch (err) {
        if (err.message === 'job-sumiu' || err.message === 'token') throw err;
        falhas++;
        if (falhas === 3) logSerial('AGY', 'Sem conexão com o PC agora; continuo tentando...', 'warn');
      }
      if (Date.now() - inicio > 45 * 60000) throw new Error('demorou demais');
      await new Promise((ok) => setTimeout(ok, falhas ? 4000 : 2000));
    }
  }

  // Se o app foi fechado no meio de uma tarefa, ao abrir de novo ele busca a resposta que ficou no PC
  async function retomarJobAgy() {
    const jobId = (() => { try { return localStorage.getItem('claudinho_job_agy'); } catch (_) { return null; } })();
    const base = (localStorage.getItem('claudinho_hub_url') || '').trim().replace(/\/+$/, '');
    const token = (localStorage.getItem('claudinho_hub_token') || '').trim();
    if (!jobId || !base || !token || isWorkingOnTask) return;
    isWorkingOnTask = true;
    const porAgente = {};
    try {
      logSerial('AGY', 'Retomando a tarefa do Antigravity que ficou em andamento...', 'sys');
      await acompanharJobAgy(base, token, jobId, (ev) => {
        if (ev.type === 'progresso') avisarProgressoAgy(ev.data);
        else if (ev.type === 'text' && ev.agent) porAgente[ev.agent] = (porAgente[ev.agent] || '') + ev.data;
      });
      let r = String(porAgente.resposta || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_#`>]+/g, '').replace(/\s+/g, ' ').trim();
      if (r.length > 600) r = r.slice(0, 600).replace(/\s+\S*$/, '') + '...';
      r = await traduzirSeIngles(r);
      replyLine.textContent = r || 'O Antigravity terminou a tarefa anterior.';
      await speakText(r ? 'Sobre a tarefa que você pediu antes, o Antigravity respondeu: ' + r : 'O Antigravity terminou a tarefa que você pediu antes.');
    } catch (err) {
      logSerial('AGY', `Não deu para retomar a tarefa (${err.message}).`, 'warn');
    } finally {
      isWorkingOnTask = false;
      try { localStorage.removeItem('claudinho_job_agy'); } catch (_) {}
    }
  }
  setTimeout(retomarJobAgy, 4000);

  async function sendToAntigravity(task) {
    passoAgy = 0;
    ultimoProgressoFalado = 0;
    if (isWorkingOnTask) {
      const msg = 'Uai, o Antigravity ainda tá mexendo na tarefa anterior! Mas cê pode ir conversando comigo enquanto isso.';
      replyLine.textContent = msg;
      speakText(msg);
      return;
    }
    const base = (localStorage.getItem('claudinho_hub_url') || '').trim().replace(/\/+$/, '');
    const token = (localStorage.getItem('claudinho_hub_token') || '').trim();
    if (!base || !token) {
      const msg = 'Para eu usar o Antigravity, coloque o endereço do PC e o token na engrenagem.';
      replyLine.textContent = msg;
      speakText(msg);
      return;
    }
    const taskFinal = anexarContextoBox(task);
    isWorkingOnTask = true;
    replyLine.textContent = 'Uai, vou vê... peraí! Mandei esse trem pro Antigravity no PC (pode ir conversando comigo).';
    logSerial('AGY', `Tarefa enviada ao Antigravity em segundo plano: "${task}"`, 'sys');
    speakText('Uai, vou vê... peraí! Já mandei esse trem pro Antigravity lá no PC. Pode ir conversando comigo enquanto ele trabalha!');
    const porAgente = {};
    let ultimoAgente = '';
    try {
      // Tarefa vira um "job" no PC: se o iPhone cair ou o app fechar, o Antigravity continua e a resposta fica guardada
      const resIni = await fetch(base + '/api/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Token': token },
        body: JSON.stringify({ text: taskFinal, job: true }),
      });
      if (resIni.status === 401) throw new Error('token');
      if (resIni.status === 409) throw new Error('ocupado');
      if (!resIni.ok) throw new Error('HTTP ' + resIni.status);
      const { id: jobId } = await resIni.json();
      try { localStorage.setItem('claudinho_job_agy', jobId); } catch (_) {}
      await acompanharJobAgy(base, token, jobId, (ev) => {
        if (ev.type === 'status') {
          replyLine.textContent = ev.data;
          logSerial('AGY', ev.data, 'warn');
        } else if (ev.type === 'progresso') {
          avisarProgressoAgy(ev.data);
        } else if (ev.type === 'text' && ev.agent) {
          porAgente[ev.agent] = (porAgente[ev.agent] || '') + ev.data;
          ultimoAgente = ev.agent;
        }
      });
      try { localStorage.removeItem('claudinho_job_agy'); } catch (_) {}
      if (porAgente.atalho && !porAgente.resposta) porAgente.resposta = await resumirResultadoAtalho(porAgente.atalho);
      carregarAtalhos();
      if (typeof checarPrintRecebidoAgora === 'function') checarPrintRecebidoAgora().catch(() => {});
      // A resposta final do Antigravity vem do hub como agente 'resposta' (lida da conversa dele)
      const bruto = (porAgente.resposta || porAgente[ultimoAgente] || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_#`>]+/g, '').replace(/\s+/g, ' ').trim();
      let resumo = bruto.length > 600 ? bruto.slice(0, 600).replace(/\s+\S*$/, '') + '...' : bruto;
      resumo = await traduzirSeIngles(resumo);
      isWorkingOnTask = false;
      // Wait gently if Claudinho is currently mid-sentence talking with the user
      let waited = 0;
      while ((isSpeaking || isProcessingAI) && waited < 15000) {
        await new Promise((r) => setTimeout(r, 300));
        waited += 300;
      }
      replyLine.textContent = resumo || 'Prontim! O Antigravity terminou esse trem.';
      logSerial('AGY', 'Tarefa concluída.', 'info');
      await speakText(resumo ? 'O Antigravity respondeu: ' + resumo : 'O Antigravity terminou, mas não mandou resposta. Quer que eu pergunte de novo?');
    } catch (err) {
      isWorkingOnTask = false;
      const msg = err.message === 'token'
        ? 'O token do PC está errado. Confira na engrenagem.'
        : err.message === 'ocupado'
          ? 'O Antigravity ainda está fazendo a tarefa anterior. Tenta de novo daqui a pouco.'
          : 'Não consegui falar com o PC. Veja se o hub e o túnel estão ligados na Marola.';
      replyLine.textContent = msg;
      logSerial('AGY', `Falha: ${err.message}`, 'err');
      await speakText(msg);
    } finally {
      isWorkingOnTask = false;
    }
  }

  // ===== Prints da Tela (Windows e TV Box substituindo os olhos do Claudinho) =====
  const btnLastPrint = document.getElementById('btnLastPrint');
  const eyesPrintView = document.getElementById('eyesPrintView');
  const printTitle = document.getElementById('printTitle');
  const printMeta = document.getElementById('printMeta');
  const printStage = document.getElementById('printStage');
  const printLoading = document.getElementById('printLoading');
  const printErr = document.getElementById('printErr');
  const printImg = document.getElementById('printImg');
  const btnPrintPC = document.getElementById('btnPrintPC');
  const btnPrintBox = document.getElementById('btnPrintBox');
  const btnPrintRefresh = document.getElementById('btnPrintRefresh');
  const btnPrintSave = document.getElementById('btnPrintSave');
  const btnPrintClose = document.getElementById('btnPrintClose');

  let printAlvoAtual = 'pc';
  let printBlobAtual = null;
  let printUrlAtual = '';
  let printMimeAtual = 'image/jpeg';
  let printCarregando = false;
  let ultimoPrintIdVisto = '';
  let checandoPrintRemoto = false;

  function nomeBonitoAlvo(alvo) {
    return alvo === 'box' ? 'TV Box' : 'Windows';
  }
  function baseEHeadersPrint() {
    const base = (localStorage.getItem('claudinho_hub_url') || '').trim().replace(/\/+$/, '');
    const token = (localStorage.getItem('claudinho_hub_token') || '').trim();
    if (IS_STATIC_HOST) {
      return { ok: Boolean(base && token), base, headers: { 'X-Token': token } };
    }
    return { ok: true, base: '', headers: {} };
  }
  function temAcessoPrint() {
    return baseEHeadersPrint().ok;
  }
  function printVisivel() {
    return Boolean(eyesPrintView && !eyesPrintView.classList.contains('hidden'));
  }
  function atualizarBotaoPrintTopo() {
    // pode ser chamada no início, antes do botão existir: aí só ignora (ela roda de novo depois)
    try { if (!btnLastPrint) return; } catch (_) { return; }
    const aberto = printVisivel();
    const mostrar = eyesOnlyMode && (temAcessoPrint() || Boolean(printUrlAtual) || aberto);
    btnLastPrint.classList.toggle('hidden', !mostrar);
    btnLastPrint.classList.toggle('print-active', aberto);
    btnLastPrint.innerHTML = aberto ? '&#128064;' : '&#128247;';
    btnLastPrint.title = aberto ? 'Voltar para os olhinhos' : 'Ver ou tirar print da tela (substitui os olhos)';
  }
  function atualizarBotoesAlvoPrint() {
    if (btnPrintPC) btnPrintPC.classList.toggle('active', printAlvoAtual === 'pc');
    if (btnPrintBox) btnPrintBox.classList.toggle('active', printAlvoAtual === 'box');
    if (btnPrintRefresh) btnPrintRefresh.disabled = printCarregando;
    if (btnPrintPC) btnPrintPC.disabled = printCarregando;
    if (btnPrintBox) btnPrintBox.disabled = printCarregando;
    if (btnPrintSave) btnPrintSave.disabled = printCarregando || !printBlobAtual;
  }
  function mostrarPrintNosOlhosBase(alvo) {
    if (!eyesPrintView) return;
    printAlvoAtual = alvo === 'box' ? 'box' : 'pc';
    if (printTitle) printTitle.textContent = nomeBonitoAlvo(printAlvoAtual);
    if (printStage) printStage.classList.remove('zoomed');
    if (screenSleeping) setScreenSleep(false);
    // Se estava nas configurações no celular, volta para a tela dos olhos para mostrar o print
    if (document.body.classList.contains('pwa-settings-open')) {
      setEyesFullscreen(true, false);
    }
    eyesPrintView.classList.remove('hidden');
    if (amoledScreen) amoledScreen.classList.add('showing-print');
    document.body.classList.add('showing-print');
    atualizarBotoesAlvoPrint();
    atualizarBotaoPrintTopo();
  }
  function fecharPrintOlhos() {
    if (!eyesPrintView) return;
    eyesPrintView.classList.add('hidden');
    if (amoledScreen) amoledScreen.classList.remove('showing-print');
    document.body.classList.remove('showing-print');
    if (printStage) printStage.classList.remove('zoomed');
    atualizarBotaoPrintTopo();
  }
  function exibirBlobPrintNosOlhos(blob, info = {}) {
    const target = info.alvo === 'box' ? 'box' : 'pc';
    const nomeAlvo = nomeBonitoAlvo(target);
    if (info.id) ultimoPrintIdVisto = String(info.id);
    if (printUrlAtual) { try { URL.revokeObjectURL(printUrlAtual); } catch (_) {} }
    printBlobAtual = blob;
    printMimeAtual = blob.type || info.mime || 'image/jpeg';
    printUrlAtual = URL.createObjectURL(blob);
    mostrarPrintNosOlhosBase(target);
    const dataRef = info.time ? new Date(info.time) : new Date();
    const hora = isNaN(dataRef.getTime())
      ? new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : dataRef.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const kb = Math.round(blob.size / 1024);
    const prefixo = info.legenda ? `${info.legenda} • ` : '';
    if (printMeta) printMeta.textContent = `${prefixo}${hora} • ${kb} KB (toque para zoom)`;
    if (printImg) {
      printImg.src = printUrlAtual;
      printImg.classList.remove('hidden');
    }
    if (printLoading) printLoading.classList.add('hidden');
    if (printErr) printErr.classList.add('hidden');
    atualizarBotoesAlvoPrint();
    atualizarBotaoPrintTopo();
    logSerial('PRINT', `Print exibido no lugar dos olhos (${nomeAlvo}, ${kb} KB).`, 'info');
  }
  function alternarPrintNosOlhos() {
    if (printVisivel()) {
      fecharPrintOlhos();
      return;
    }
    if (printUrlAtual && printImg) {
      mostrarPrintNosOlhosBase(printAlvoAtual);
      if (printLoading) printLoading.classList.add('hidden');
      if (printErr) printErr.classList.add('hidden');
      printImg.classList.remove('hidden');
      atualizarBotoesAlvoPrint();
    } else {
      pedirPrintTela('pc', { falar: false });
    }
  }
  async function salvarPrintAtual() {
    if (!printBlobAtual) return;
    const ext = printMimeAtual.includes('png') ? 'png' : 'jpg';
    const carimbo = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const nome = `claudinho-print-${printAlvoAtual}-${carimbo}.${ext}`;
    try {
      const arquivo = new File([printBlobAtual], nome, { type: printMimeAtual });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [arquivo] })) {
        await navigator.share({ files: [arquivo], title: `Print da tela (${nomeBonitoAlvo(printAlvoAtual)})` });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    const a = document.createElement('a');
    a.href = printUrlAtual;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  async function pedirPrintTela(alvo = 'pc', opcoes = {}) {
    const target = alvo === 'box' ? 'box' : 'pc';
    const nomeAlvo = nomeBonitoAlvo(target);
    const falar = opcoes.falar !== false;
    const silenciosoInicio = Boolean(opcoes.silenciosoInicio);

    if (printCarregando) return;
    const cfgPrint = baseEHeadersPrint();
    if (!cfgPrint.ok) {
      const msg = 'Para eu te mostrar prints da tela no lugar dos olhos, coloque o endereço do PC e o token na engrenagem.';
      replyLine.textContent = msg;
      if (falar) await speakText(msg);
      return;
    }

    printCarregando = true;
    mostrarPrintNosOlhosBase(target);
    if (printMeta) printMeta.textContent = 'Capturando agora...';
    if (printLoading) {
      printLoading.textContent = target === 'box' ? 'Conectando na TV Box e capturando tela...' : 'Capturando tela do Windows...';
      printLoading.classList.remove('hidden');
    }
    if (printErr) printErr.classList.add('hidden');
    if (printImg) printImg.classList.add('hidden');
    atualizarBotoesAlvoPrint();
    logSerial('PRINT', `Solicitando print da tela (${nomeAlvo})...`, 'sys');

    if (falar && !silenciosoInicio) {
      replyLine.textContent = `Tô pegando o print da tela ${target === 'box' ? 'da TV Box' : 'do Windows'}, peraí...`;
      speakText(`Uai, peraí, tô pegando o print da tela ${target === 'box' ? 'da TV Box' : 'do Windows'}!`);
    }

    try {
      const url = `${cfgPrint.base}/api/screenshot?alvo=${encodeURIComponent(target)}&t=${Date.now()}`;
      const r = await fetch(url, { method: 'GET', headers: cfgPrint.headers, cache: 'no-store' });
      if (r.status === 401) throw new Error('token');
      if (r.status === 404) throw new Error('hub-antigo');
      if (!r.ok) {
        const detalhe = await r.text().catch(() => '');
        throw new Error(detalhe || `HTTP ${r.status}`);
      }
      const blob = await r.blob();
      if (!blob || blob.size < 200) throw new Error('imagem vazia');
      exibirBlobPrintNosOlhos(blob, {
        alvo: r.headers.get('X-Screenshot-Target') || target,
        time: r.headers.get('X-Screenshot-Time') || '',
        id: r.headers.get('X-Screenshot-Id') || '',
      });
      setMood('happy', 5000);
      if (falar) {
        let esperou = 0;
        while (isSpeaking && esperou < 6000) { await new Promise((ok) => setTimeout(ok, 200)); esperou += 200; }
        const okMsg = target === 'box' ? 'Prontim! Coloquei a tela da TV Box aqui no lugar dos meus olhos.' : 'Prontim! Coloquei a tela do Windows aqui no lugar dos meus olhos.';
        replyLine.textContent = okMsg;
        await speakText(okMsg);
      }
    } catch (err) {
      const msg = err.message === 'token'
        ? 'O token do PC está errado. Confira na engrenagem.'
        : err.message === 'hub-antigo'
          ? 'O hub do PC ainda está na versão antiga sem prints. Reinicie o hub no PC.'
          : `Não consegui tirar o print ${target === 'box' ? 'da TV Box' : 'do Windows'}: ${err.message}`;
      if (printLoading) printLoading.classList.add('hidden');
      if (printErr) {
        printErr.textContent = msg;
        printErr.classList.remove('hidden');
      }
      if (printMeta) printMeta.textContent = 'Falha ao capturar';
      replyLine.textContent = msg;
      logSerial('PRINT', `Erro: ${err.message}`, 'err');
      if (falar) {
        let esperou = 0;
        while (isSpeaking && esperou < 6000) { await new Promise((ok) => setTimeout(ok, 200)); esperou += 200; }
        await speakText(msg);
      }
    } finally {
      printCarregando = false;
      atualizarBotoesAlvoPrint();
    }
  }

  // Recebimento automático de prints empurrados pelo PC / Hub / Antigravity (POST /api/screenshot/push)
  async function checarPrintRecebidoAgora(opcoes = {}) {
    if (checandoPrintRemoto || printCarregando) return;
    const cfgPrint = baseEHeadersPrint();
    if (!cfgPrint.ok) return;
    checandoPrintRemoto = true;
    try {
      const qs = new URLSearchParams({ onlyPush: '1' });
      if (ultimoPrintIdVisto && !opcoes.inicial) qs.set('after', ultimoPrintIdVisto);
      const r = await fetch(`${cfgPrint.base}/api/screenshot/latest?${qs.toString()}`, {
        method: 'GET',
        headers: cfgPrint.headers,
        cache: 'no-store',
      });
      if (r.status === 204 || !r.ok) return;
      const meta = await r.json().catch(() => null);
      if (!meta || !meta.id || meta.id === ultimoPrintIdVisto) return;
      ultimoPrintIdVisto = String(meta.id);
      const idadeMs = meta.time ? Date.now() - Date.parse(meta.time) : 0;
      if (opcoes.inicial && idadeMs > 60000) return;
      if (meta.cleared) {
        if (printVisivel()) fecharPrintOlhos();
        return;
      }
      const rImg = await fetch(`${cfgPrint.base}/api/screenshot/latest/image?id=${encodeURIComponent(meta.id)}&t=${Date.now()}`, {
        method: 'GET',
        headers: cfgPrint.headers,
        cache: 'no-store',
      });
      if (!rImg.ok) return;
      const blob = await rImg.blob();
      if (!blob || blob.size < 200) return;
      exibirBlobPrintNosOlhos(blob, {
        alvo: meta.alvo || 'pc',
        time: meta.time || '',
        id: meta.id,
        legenda: meta.legenda || '',
      });
      playChime(660, 0.08);
    } catch (_) {
      // silencioso: o hub pode estar offline temporariamente
    } finally {
      checandoPrintRemoto = false;
    }
  }

  if (btnLastPrint) btnLastPrint.addEventListener('click', alternarPrintNosOlhos);
  if (btnPrintClose) btnPrintClose.addEventListener('click', fecharPrintOlhos);
  if (btnPrintRefresh) btnPrintRefresh.addEventListener('click', () => pedirPrintTela(printAlvoAtual, { falar: false }));
  if (btnPrintPC) btnPrintPC.addEventListener('click', () => pedirPrintTela('pc', { falar: false }));
  if (btnPrintBox) btnPrintBox.addEventListener('click', () => pedirPrintTela('box', { falar: false }));
  if (btnPrintSave) btnPrintSave.addEventListener('click', salvarPrintAtual);
  if (printImg) printImg.addEventListener('click', () => { if (printStage) printStage.classList.toggle('zoomed'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && printVisivel()) fecharPrintOlhos(); });
  atualizarBotaoPrintTopo();
  setTimeout(() => checarPrintRecebidoAgora({ inicial: true }), 2200);
  setInterval(() => {
    if (!document.hidden && temAcessoPrint() && !printCarregando) checarPrintRecebidoAgora();
  }, 4000);

  // App State
  let uiState = 'idle'; // idle | listening | thinking | speaking
  let alwaysListening = false;
  let listenMode = 'wake'; // 'wake' (acorda com "Claudinho", conversa até "vai dormir") | 'continuous'
  let inConversation = false; // true after hearing "Claudinho", false after "vai dormir"
  let ttsEnabled = true;
  let screenSleeping = false;
  let ultimaAtividadeMs = Date.now(); // última vez que ouviu, pensou ou falou (para dormir quando fica quieto)
  const DORMIR_APOS_MS = 60000;
  let ledColor = '#38bdf8';
  let isProcessingAI = false;
  let isSpeaking = false;
  let currentAudio = null;
  let activeTimerInterval = null;

  // Audio & Dual-Engine Speech Recognition (Native Web Speech + Auto Offline Whisper VAD Fallback)
  let recognition = null;
  let audioCtx = null;
  let analyser = null;
  let micStream = null;
  let micLevel = 0;
  let useWhisperFallback = false;
  let whisperPipeline = null;
  let whisperLoading = false;
  let vadActive = false;
  let vadSpeaking = false;
  let vadSilenceMs = 0;
  let vadChunks = [];
  let vadProcessor = null;
  let vadSampleRate = 16000;
  let interimDebounceTimer = null;
  let lastInterimText = '';
  let speakWatchdog = null;

  // =========================================================================
  // UART0 Serial Logger (Authentic ESP-IDF format)
  // =========================================================================
  function logSerial(tag, msg, level = 'info') {
    const t = Math.floor(performance.now());
    const prefix = level === 'err' ? 'E' : level === 'warn' ? 'W' : 'I';
    const line = document.createElement('div');
    line.className = `log-${level}`;
    line.textContent = `${prefix} (${t}) ${tag}: ${msg}`;
    serialOutput.appendChild(line);
    serialOutput.scrollTop = serialOutput.scrollHeight;
  }

  function bootSequence() {
    const steps = [
      [0, 'BOOT', 'ESP-ROM:esp32s3-20210327 | Build: Claudinho-v1.0', 'sys'],
      [120, 'MEM', 'Octal PSRAM 8MB detected (ESP32-S3R8 @ 240MHz)', 'info'],
      [260, 'AMOLED', 'CO5300 1.75" 466x466 QSPI initialized | CST9217 Touch OK', 'info'],
      [420, 'AUDIO', 'ES7210 Dual-Mic ADC + AEC ready | ES8311 DAC ready', 'info'],
      [580, 'ESP-SR', 'WakeNet9 loaded -> Palavra-chave: "CLAUDINHO"', 'sys'],
      [740, 'WIFI', 'Connected to LocalHost Bridge (RSSI -46 dBm)', 'info'],
      [900, 'CLAUDINHO', 'Bot IA Gratuito pronto! Clique em "Ativar Escuta Contínua" ou fale.', 'ai'],
    ];
    steps.forEach(([delay, tag, msg, lvl]) => {
      setTimeout(() => logSerial(tag, msg, lvl), delay);
    });
  }

  // =========================================================================
  // Hardware Visual Controls (LED, Brightness, Sleep, Timers)
  // =========================================================================
  function setLedColor(hex) {
    ledColor = hex;
    ledColorPicker.value = hex;
    ledHexVal.textContent = hex;
    headerLedDot.style.background = hex;
    headerLedDot.style.boxShadow = `0 0 12px ${hex}`;
    rgbHalo.style.boxShadow = `0 0 46px ${hex}66, 0 0 14px ${hex}99`;
  }

  function setBrightness(val) {
    const clamped = Math.max(15, Math.min(100, Number(val)));
    brightnessSlider.value = clamped;
    brightnessVal.textContent = `${clamped}%`;
    amoledScreen.style.filter = `brightness(${0.35 + (clamped / 100) * 0.65})`;
  }

  function setScreenSleep(sleep) {
    screenSleeping = sleep;
    logSerial('PMIC', sleep ? 'AMOLED entrou em modo sono (olhinhos fechados)' : 'AMOLED acordou (olhinhos abertos)', 'sys');
  }

  function startBoardTimer(seconds, label = 'Timer') {
    if (activeTimerInterval) clearInterval(activeTimerInterval);
    let remaining = Math.max(1, Math.round(seconds));
    timerLabel.textContent = label;
    timerPill.classList.remove('hidden');

    const render = () => {
      const m = String(Math.floor(remaining / 60)).padStart(2, '0');
      const s = String(remaining % 60).padStart(2, '0');
      timerCountdown.textContent = `${m}:${s}`;
    };
    render();
    logSerial('RTC', `Timer iniciado: "${label}" (${remaining}s)`, 'warn');

    activeTimerInterval = setInterval(() => {
      remaining--;
      render();
      if (remaining <= 0) {
        clearInterval(activeTimerInterval);
        activeTimerInterval = null;
        timerPill.classList.add('hidden');
        playChime(880, 0.18);
        setTimeout(() => playChime(1174, 0.25), 210);
        logSerial('RTC', `ALARME DISPARADO: ${label}`, 'warn');
        replyLine.textContent = `Alarme: ${label} finalizado!`;
        if (ttsEnabled) speakText(`Atenção! O timer ${label} terminou.`);
      }
    }, 1000);
  }

  function playChime(freq = 660, duration = 0.12) {
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)();
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, c.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + duration);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start();
      osc.stop(c.currentTime + duration);
    } catch (_) {}
  }

  function setUIState(next) {
    if (next === 'thinking' || next === 'speaking') ultimaAtividadeMs = Date.now();
    uiState = next;
    const labels = {
      idle: 'EM ESPERA',
      listening:
        listenMode === 'wake'
          ? (inConversation ? 'CONVERSANDO' : 'AGUARDANDO "CLAUDINHO"')
          : 'OUVINDO TUDO',
      thinking: 'PENSANDO...',
      speaking: 'FALANDO',
    };
    statePill.textContent = labels[next] || next.toUpperCase();
  }

  // =========================================================================
  // Cute 2-Eye Expressive AMOLED Face Renderer (60fps)
  // Only 2 glowing eyes with blinking, glances, pointer follow & expressions!
  // =========================================================================
  let phase = 0;
  let moodOverride = null; // null | 'happy' | 'love' | 'surprised' | 'sleepy' | 'confused'
  let moodTimeout = null;

  function setMood(mood, durationMs = 7000) {
    if (moodTimeout) clearTimeout(moodTimeout);
    if (!mood || mood === 'normal') {
      moodOverride = null;
      return;
    }
    moodOverride = mood;
    logSerial('FACE', `Expressão dos olhinhos: ${mood.toUpperCase()}`, 'sys');
    if (durationMs > 0) {
      moodTimeout = setTimeout(() => {
        moodOverride = null;
      }, durationMs);
    }
  }

  // Smooth animated eye parameters (scaled for full 384x384 AMOLED face)
  const eyeState = {
    lookX: 0,
    lookY: 0,
    targetLookX: 0,
    targetLookY: 0,
    leftH: 92,
    rightH: 92,
    leftW: 68,
    rightW: 68,
    blink: 0, // 0 = open, 1 = closed
    happyCurve: 0, // 0 = normal pill, 1 = cute ^ ^ happy arch
    sleepyLid: 0, // 0..0.65 top eyelid droop
    tiltLeft: 0,
    tiltRight: 0,
    bounceY: 0,
  };

  // Automatic blinking scheduler (with occasional cute double-blink!)
  let nextBlinkAt = performance.now() + 2200;
  let blinkPhase = 0; // 0 = idle, >0 = closing/opening
  let doubleBlinkQueued = false;

  // Automatic subtle random glance when idle
  let nextGlanceAt = performance.now() + 3000;
  let pointerHovering = false;

  amoledScreen.addEventListener('mousemove', (e) => {
    const rect = amoledScreen.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    pointerHovering = true;
    eyeState.targetLookX = Math.max(-1, Math.min(1, nx)) * 22;
    eyeState.targetLookY = Math.max(-1, Math.min(1, ny)) * 16;
  });

  amoledScreen.addEventListener('mouseleave', () => {
    pointerHovering = false;
    eyeState.targetLookX = 0;
    eyeState.targetLookY = 0;
  });

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function drawRoundedEye(cx, cy, w, h, radius, color, sleepyLid, tiltRad, happyAmt, isHeart, isSleepingEyes, angryCut = 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tiltRad);

    ctx.shadowColor = color;
    ctx.shadowBlur = isSleepingEyes ? 14 : 20;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;

    // Cute sleeping closed eyelids (gentle downward curved "u  u" breathing softly)
    if (isSleepingEyes) {
      const sw = w * 0.54;
      const sh = 18;
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-sw, -sh * 0.25);
      ctx.quadraticCurveTo(0, sh * 1.15, sw, -sh * 0.25);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Cute heart eye mode for "love"
    if (isHeart) {
      const s = Math.min(w, h) * 0.52;
      ctx.beginPath();
      ctx.moveTo(0, s * 0.65);
      ctx.bezierCurveTo(-s * 1.35, -s * 0.15, -s * 0.95, -s * 1.25, 0, -s * 0.45);
      ctx.bezierCurveTo(s * 0.95, -s * 1.25, s * 1.35, -s * 0.15, 0, s * 0.65);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    // Cute ^ ^ happy arch mode
    if (happyAmt > 0.55) {
      const aw = w * 0.56;
      const ah = Math.max(18, h * 0.36);
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-aw, ah * 0.45);
      ctx.quadraticCurveTo(0, -ah * 1.25, aw, ah * 0.45);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Rounded pill eye
    const eh = Math.max(6, h);
    const ew = Math.max(16, w);
    const r = Math.min(radius, ew / 2, eh / 2);

    ctx.beginPath();
    ctx.roundRect(-ew / 2, -eh / 2, ew, eh, r);
    ctx.fill();

    // Subtle soft highlight dot when eye is open enough
    if (eh > 30 && sleepyLid < 0.35) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      ctx.beginPath();
      ctx.arc(-ew * 0.17, -eh * 0.22, Math.min(8.5, ew * 0.13), 0, Math.PI * 2);
      ctx.fill();
    }

    // Sleepy / relaxed upper eyelid mask (pure AMOLED black)
    if (sleepyLid > 0.02) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#000000';
      const lidH = eh * sleepyLid;
      ctx.fillRect(-ew / 2 - 6, -eh / 2 - 6, ew + 12, lidH + 6);
    }

    // Angry angled inner-brow eyelid cut (\  / shape in pure AMOLED black)
    if (angryCut !== 0) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      if (angryCut > 0) {
        // Left eye: cut slopes down toward the right (inner) side
        ctx.moveTo(-ew / 2 - 8, -eh / 2 - 8);
        ctx.lineTo(ew / 2 + 8, -eh / 2 - 8);
        ctx.lineTo(ew / 2 + 8, -eh * 0.02);
        ctx.lineTo(-ew / 2 - 8, -eh * 0.44);
      } else {
        // Right eye: cut slopes down toward the left (inner) side
        ctx.moveTo(-ew / 2 - 8, -eh / 2 - 8);
        ctx.lineTo(ew / 2 + 8, -eh / 2 - 8);
        ctx.lineTo(ew / 2 + 8, -eh * 0.44);
        ctx.lineTo(-ew / 2 - 8, -eh * 0.02);
      }
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function drawFace() {
    requestAnimationFrame(drawFace);
    const now = performance.now();
    phase += uiState === 'thinking' ? 0.08 : uiState === 'speaking' ? 0.09 : 0.035;

    // Sample live microphone level if active
    if (analyser && alwaysListening && !isSpeaking) {
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length / 255;
      micLevel = micLevel * 0.7 + avg * 0.3;
      vuFill.style.width = `${Math.min(100, Math.round(micLevel * 220))}%`;
    } else if (uiState === 'speaking') {
      micLevel = 0.22 + Math.abs(Math.sin(phase * 2.4)) * 0.28;
      vuFill.style.width = `${Math.round(micLevel * 140)}%`;
    } else {
      micLevel *= 0.85;
      vuFill.style.width = `${Math.round(micLevel * 100)}%`;
    }

    // Determine active expression
    const expr = moodOverride || uiState;

    // Blinking logic (skip blinking during happy/love arches)
    if (expr !== 'happy' && expr !== 'love') {
      if (blinkPhase === 0 && now >= nextBlinkAt) {
        blinkPhase = 1;
        doubleBlinkQueued = Math.random() < 0.22;
      }
      if (blinkPhase > 0) {
        blinkPhase += 0.22;
        if (blinkPhase < 2) {
          eyeState.blink = Math.min(1, blinkPhase - 1);
        } else if (blinkPhase < 3) {
          eyeState.blink = Math.max(0, 3 - blinkPhase);
        } else {
          eyeState.blink = 0;
          blinkPhase = 0;
          if (doubleBlinkQueued) {
            doubleBlinkQueued = false;
            nextBlinkAt = now + 150;
          } else {
            nextBlinkAt = now + 2400 + Math.random() * 3200;
          }
        }
      }
    } else {
      eyeState.blink = lerp(eyeState.blink, 0, 0.25);
    }

    // Determine if Claudinho is actively working (show laptop + thought cloud when thinking or while Antigravity runs in background and he's not speaking/reacting)
    const isWorking = !screenSleeping && (expr === 'thinking' || (isWorkingOnTask && !isSpeaking && !moodOverride));

    // Idle random glance if user isn't moving cursor on the screen
    if (!pointerHovering) {
      if (isWorking) {
        // Scanning code on the laptop screen below
        eyeState.targetLookX = Math.sin(phase * 1.15) * 14;
        eyeState.targetLookY = 5;
      } else if (now >= nextGlanceAt) {
        if (Math.random() < 0.45) {
          eyeState.targetLookX = 0;
          eyeState.targetLookY = 0;
        } else {
          eyeState.targetLookX = (Math.random() - 0.5) * 20;
          eyeState.targetLookY = (Math.random() - 0.5) * 10;
        }
        nextGlanceAt = now + 2000 + Math.random() * 2800;
      }
    }

    if (typeof micLevel === 'number' && micLevel > 0.3) ultimaAtividadeMs = Date.now(); // ouviu voz: acorda
    // Determine if Claudinho should display the cute sleeping animation
    const isAsleep =
      screenSleeping ||
      (!isWorking && alwaysListening && listenMode === 'wake' && !inConversation && !isSpeaking && !isProcessingAI && !moodOverride) ||
      // escuta contínua: depois de 1 minuto quietinho ele cochila (continua ouvindo e acorda na hora)
      (!isWorking && listenMode === 'continuous' && !isSpeaking && !isProcessingAI && !moodOverride && uiState !== 'thinking' && uiState !== 'speaking' && Date.now() - ultimaAtividadeMs > DORMIR_APOS_MS);

    // Target parameters per expression (full circular AMOLED 384x384)
    let tLW = 68, tRW = 68, tLH = 92, tRH = 92;
    let tHappy = 0, tSleepy = 0, tTiltL = 0, tTiltR = 0, tBounce = Math.sin(phase * 0.8) * 3.5;
    let eyeColor = '#38bdf8';
    let isHeart = false;

    if (isAsleep) {
      const breath = Math.sin(phase * 0.55);
      tLW = 76 + breath * 4;
      tRW = 76 + breath * 4;
      tLH = 16;
      tRH = 16;
      tBounce = breath * 6;
      eyeColor = '#3b82f6';
      eyeState.targetLookX = 0;
      eyeState.targetLookY = 4;
    } else if (isWorking) {
      tLW = 60; tRW = 60;
      tLH = 62; tRH = 66;
      tSleepy = 0.16;
      tBounce = Math.sin(phase * 2.2) * 2.5;
      eyeColor = '#38bdf8';
    } else if (expr === 'listening') {
      tLW = 72 + micLevel * 18;
      tRW = 72 + micLevel * 18;
      tLH = 100 + micLevel * 28;
      tRH = 100 + micLevel * 28;
      eyeColor = '#38bdf8';
      tBounce = -micLevel * 12;
    } else if (expr === 'thinking') {
      tLW = 66; tRW = 66;
      tLH = 68; tRH = 74;
      tSleepy = 0.22;
      eyeColor = '#38bdf8';
    } else if (expr === 'speaking') {
      const pulse = Math.abs(Math.sin(phase * 1.9));
      tLW = 72; tRW = 72;
      tLH = 84 + pulse * 22;
      tRH = 84 + pulse * 22;
      tBounce = -pulse * 9;
      eyeColor = '#38bdf8';
    } else if (expr === 'happy') {
      tLW = 82; tRW = 82;
      tLH = 82; tRH = 82;
      tHappy = 1;
      tBounce = -Math.abs(Math.sin(phase * 2.0)) * 10;
      eyeColor = '#38bdf8';
    } else if (expr === 'love') {
      tLW = 86; tRW = 86;
      tLH = 86; tRH = 86;
      isHeart = true;
      tBounce = -Math.abs(Math.sin(phase * 2.2)) * 11;
      eyeColor = '#38bdf8';
    } else if (expr === 'surprised') {
      tLW = 84; tRW = 84;
      tLH = 114; tRH = 114;
      tBounce = -8;
      eyeColor = '#38bdf8';
    } else if (expr === 'sleepy') {
      tLW = 74; tRW = 74;
      tLH = 56; tRH = 56;
      tSleepy = 0.48;
      tBounce = Math.sin(phase * 0.45) * 4;
      eyeColor = '#3b82f6';
    } else if (expr === 'confused') {
      tLW = 62; tRW = 78;
      tLH = 60; tRH = 98;
      tTiltL = -0.14;
      tTiltR = 0.08;
      eyeColor = '#38bdf8';
    } else if (expr === 'angry') {
      tLW = 76; tRW = 76;
      tLH = 82; tRH = 82;
      tTiltL = 0.1;
      tTiltR = -0.1;
      tBounce = Math.sin(phase * 7.5) * 2.5;
      eyeColor = '#ff2a4b';
    }

    // Smooth interpolation
    eyeState.lookX = lerp(eyeState.lookX, eyeState.targetLookX, 0.12);
    eyeState.lookY = lerp(eyeState.lookY, eyeState.targetLookY, 0.12);
    eyeState.leftW = lerp(eyeState.leftW, tLW, 0.18);
    eyeState.rightW = lerp(eyeState.rightW, tRW, 0.18);
    eyeState.leftH = lerp(eyeState.leftH, tLH, 0.18);
    eyeState.rightH = lerp(eyeState.rightH, tRH, 0.18);
    eyeState.happyCurve = lerp(eyeState.happyCurve, tHappy, 0.22);
    eyeState.sleepyLid = lerp(eyeState.sleepyLid, tSleepy, 0.18);
    eyeState.tiltLeft = lerp(eyeState.tiltLeft, tTiltL, 0.18);
    eyeState.tiltRight = lerp(eyeState.tiltRight, tTiltR, 0.18);
    eyeState.bounceY = lerp(eyeState.bounceY, tBounce, 0.18);

    const w = orbCanvas.width;
    const h = orbCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const baseCenterY = isWorking ? h * 0.41 : h / 2;
    const centerY = baseCenterY + eyeState.bounceY + eyeState.lookY;
    const eyeSpacing = isWorking ? 64 : 74;
    const leftX = w / 2 - eyeSpacing + eyeState.lookX;
    const rightX = w / 2 + eyeSpacing + eyeState.lookX;

    const blinkScale = isAsleep ? 1 : (1 - eyeState.blink * 0.9);
    const curLH = eyeState.leftH * blinkScale;
    const curRH = eyeState.rightH * blinkScale;

    const isAngry = !isAsleep && !isWorking && expr === 'angry';
    drawRoundedEye(leftX, centerY, eyeState.leftW, curLH, 34, eyeColor, eyeState.sleepyLid, eyeState.tiltLeft, eyeState.happyCurve, isHeart, isAsleep, isAngry ? 1 : 0);
    drawRoundedEye(rightX, centerY, eyeState.rightW, curRH, 34, eyeColor, eyeState.sleepyLid, eyeState.tiltRight, eyeState.happyCurve, isHeart, isAsleep, isAngry ? -1 : 0);

    // Working animation: cute laptop with typing paws + floating thought cloud!
    if (!isAsleep && isWorking) {
      drawThoughtCloud(w * 0.72, h * 0.17 + Math.sin(phase * 1.6) * 4.5, phase);
      drawWorkingLaptop(w * 0.5, h * 0.77, phase);
    }
  }

  function drawWorkingLaptop(cx, cy, t) {
    ctx.save();
    ctx.translate(cx, cy);

    // Soft cyan screen glow radiating upward
    const screenGlow = ctx.createRadialGradient(0, -18, 8, 0, -24, 92);
    screenGlow.addColorStop(0, 'rgba(56, 189, 248, 0.24)');
    screenGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = screenGlow;
    ctx.beginPath();
    ctx.arc(0, -18, 92, 0, Math.PI * 2);
    ctx.fill();

    // Laptop screen (open lid)
    const lidW = 114;
    const lidH = 66;
    const lidY = -lidH - 4;
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#071426';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-lidW / 2, lidY, lidW, lidH, 8);
    ctx.fill();
    ctx.stroke();

    // Animated glowing code lines inside the laptop screen (all blue shades)
    ctx.shadowBlur = 6;
    const lineColors = ['#38bdf8', '#7dd3fc', '#0ea5e9', '#bae6fd'];
    for (let i = 0; i < 4; i++) {
      const prog = ((t * 1.9 + i * 0.75) % 2.4) / 2.4;
      const barW = 24 + Math.min(1, prog * 1.4) * (lidW - 44);
      const y = lidY + 13 + i * 13;
      ctx.fillStyle = lineColors[i % lineColors.length];
      ctx.beginPath();
      ctx.roundRect(-lidW / 2 + 12, y, barW, 5, 2.5);
      ctx.fill();
    }
    // Blinking cursor on the last code line
    if (Math.sin(t * 7) > 0) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(lidW / 2 - 22, lidY + 51, 4, 7);
    }

    // Laptop keyboard base (trapezoid perspective)
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#0f2138';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-lidW / 2 - 2, -2);
    ctx.lineTo(lidW / 2 + 2, -2);
    ctx.lineTo(lidW / 2 + 26, 26);
    ctx.lineTo(-lidW / 2 - 26, 26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Mini glowing keyboard key rows
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(125, 211, 252, 0.35)';
    for (let row = 0; row < 2; row++) {
      const ky = 5 + row * 9;
      const kw = 10;
      for (let col = -4; col <= 4; col++) {
        const kx = col * 13 - kw / 2;
        ctx.beginPath();
        ctx.roundRect(kx, ky, kw, 5, 1.5);
        ctx.fill();
      }
    }

    // Cute alternating typing hands/paws tapping the keyboard!
    const leftTap = Math.max(0, Math.sin(t * 11));
    const rightTap = Math.max(0, Math.sin(t * 11 + Math.PI));

    // Tiny key-press spark flash when a paw lands (blue)
    if (leftTap < 0.22) {
      ctx.fillStyle = '#7dd3fc';
      ctx.beginPath();
      ctx.arc(-28, 12, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (rightTap < 0.22) {
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(28, 12, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Left paw (blue)
    ctx.shadowColor = '#38bdf8';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#bae6fd';
    ctx.beginPath();
    ctx.ellipse(-30 + Math.sin(t * 5.5) * 4, 15 - leftTap * 12, 13, 9, -0.18, 0, Math.PI * 2);
    ctx.fill();

    // Right paw
    ctx.beginPath();
    ctx.ellipse(30 + Math.cos(t * 5.5) * 4, 15 - rightTap * 12, 13, 9, 0.18, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawThoughtCloud(cx, cy, t) {
    ctx.save();
    const glowColor = '#38bdf8';
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#bae6fd';

    // Trailing thought bubble dots leading up from the eyes
    const bob1 = Math.sin(t * 2.4) * 2.5;
    const bob2 = Math.sin(t * 2.4 + 0.8) * 2.5;
    ctx.beginPath();
    ctx.arc(cx - 46, cy + 44 + bob1, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx - 32, cy + 30 + bob2, 8.5, 0, Math.PI * 2);
    ctx.fill();

    // Fluffy cloud silhouette (overlapping circles)
    ctx.beginPath();
    ctx.arc(cx - 22, cy + 4, 17, 0, Math.PI * 2);
    ctx.arc(cx - 4, cy - 10, 21, 0, Math.PI * 2);
    ctx.arc(cx + 18, cy - 4, 18, 0, Math.PI * 2);
    ctx.arc(cx + 26, cy + 8, 14, 0, Math.PI * 2);
    ctx.arc(cx + 2, cy + 10, 17, 0, Math.PI * 2);
    ctx.fill();

    // 3 animated pulsing dots inside the cloud (deep blue)
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#0369a1';
    for (let i = 0; i < 3; i++) {
      const bounce = Math.max(0, Math.sin(t * 3.5 - i * 0.9)) * 4.5;
      ctx.beginPath();
      ctx.arc(cx - 12 + i * 13, cy + 3 - bounce, 3.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  drawFace();

  // =========================================================================
  // Text-to-Speech (Neural PT-BR via /api/tts — Natural Human Voice!)
  // =========================================================================
  function stopCurrentSpeech() {
    try { if (typeof iosPlayer !== 'undefined' && iosPlayer && !iosPlayer.paused) iosPlayer.pause(); } catch (_) {}
    if (currentAudio) {
      try {
        currentAudio.pause();
        currentAudio.src = '';
      } catch (_) {}
      currentAudio = null;
    }
    if ('speechSynthesis' in window) {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel();
    }
  }

  // Unlock Web Audio & SpeechSynthesis on first user tap (required by Android/iOS Chrome PWA!)
  let speechUnlocked = false;
  function unlockMobileAudio() {
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    if (alwaysListening && !isSpeaking) voltarSessaoParaOuvir();
    if (!speechUnlocked && 'speechSynthesis' in window) {
      speechUnlocked = true;
      try {
        window.speechSynthesis.getVoices();
        const u = new SpeechSynthesisUtterance('oi');
        u.volume = 0.01; // iPhone ignora frase vazia: precisa de texto de verdade para destravar a voz
        u.lang = 'pt-BR';
        window.speechSynthesis.speak(u);
      } catch (_) {}
    }
  }
  document.addEventListener('pointerdown', unlockMobileAudio, { passive: true });
  document.addEventListener('touchstart', unlockMobileAudio, { passive: true });
  if ('speechSynthesis' in window) {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }

  // iPhone: com o microfone aberto o iOS manda o som para o alto-falante de ligação (mudo/baixinho).
  // Por isso, no iPhone, desligamos o microfone enquanto o Claudinho fala e religamos depois.
  const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  // iPhone: a voz do sistema (speechSynthesis) costuma ficar muda no app da tela de início
  // e respeita a chave do silencioso. Então no iPhone falamos tocando um MP3 num <audio>
  // que é destravado no primeiro toque e reaproveitado sempre (o iOS só deixa tocar depois sem toque assim).
  if (IS_IOS) {
    try {
      const metaRef = document.createElement('meta');
      metaRef.name = 'referrer';
      metaRef.content = 'no-referrer';
      document.head.appendChild(metaRef);
    } catch (_) {}
  }
  const iosPlayer = IS_IOS ? new Audio() : null;
  if (iosPlayer) {
    iosPlayer.preload = 'auto';
    iosPlayer.setAttribute('playsinline', '');
  }
  function wavSilencioso() {
    const n = 800, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf);
    const w = (o, t) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)); };
    w(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, 8000, true); d.setUint32(28, 16000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
    w(36, 'data'); d.setUint32(40, n * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }
  let iosPlayerUnlocked = false;
  function destravarPlayerIOS() {
    if (!iosPlayer || iosPlayerUnlocked) return;
    iosPlayer.src = wavSilencioso();
    const p = iosPlayer.play();
    if (p && p.then) p.then(() => { iosPlayerUnlocked = true; }).catch(() => {});
    else iosPlayerUnlocked = true;
  }
  ['touchend', 'click'].forEach((ev) => document.addEventListener(ev, destravarPlayerIOS, { passive: true }));

  function partesDaFala(texto) {
    const limpo = String(texto || '')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/[*_#`~]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const partes = [];
    let resto = limpo;
    while (resto.length > 180) {
      let corte = Math.max(resto.lastIndexOf('. ', 180), resto.lastIndexOf('! ', 180), resto.lastIndexOf('? ', 180), resto.lastIndexOf(', ', 180));
      if (corte < 60) corte = resto.lastIndexOf(' ', 180);
      if (corte < 1) corte = 180;
      partes.push(resto.slice(0, corte + 1).trim());
      resto = resto.slice(corte + 1).trim();
    }
    if (resto) partes.push(resto);
    return partes;
  }
  function tocarNoPlayer(url) {
    return new Promise((resolve, reject) => {
      const fim = () => { limpar(); resolve(); };
      const erro = () => { limpar(); reject(new Error('audio-erro')); };
      const limpar = () => { iosPlayer.removeEventListener('ended', fim); iosPlayer.removeEventListener('error', erro); };
      iosPlayer.addEventListener('ended', fim);
      iosPlayer.addEventListener('error', erro);
      iosPlayer.src = url;
      iosPlayer.volume = 1;
      const p = iosPlayer.play();
      if (p && p.catch) p.catch((e) => { limpar(); reject(e); });
    });
  }
  // Divide a fala em pedaços (frases) para a voz neural começar logo na primeira
  function partirFala(texto) {
    const frases = String(texto || '').replace(/\s+/g, ' ').trim().match(/[\s\S]*?[.!?…]+["')\]]*(?=\s|$)\s*|[\s\S]+$/g) || [];
    const partes = [];
    let atual = '';
    for (const f of frases) {
      // a primeira parte é curta (começa a falar rápido); as outras juntam frases
      const limite = partes.length === 0 ? 60 : 240;
      if (atual && (atual + f).length > limite) { partes.push(atual.trim()); atual = ''; }
      atual += f;
    }
    if (atual.trim()) partes.push(atual.trim());
    return partes.length ? partes : [String(texto || '')];
  }
  async function pedirAudioNeural(base, token, texto, voz) {
    const ctrl = new AbortController();
    const limite = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await fetch(base + '/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Token': token },
        body: JSON.stringify({ text: texto, voice: voz || 'pt-BR-AntonioNeural' }),
        signal: ctrl.signal,
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.blob();
    } finally {
      clearTimeout(limite);
    }
  }
  async function tocarBlobNeural(blob) {
    const url = URL.createObjectURL(blob);
    try {
      if (IS_IOS && iosPlayer) {
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
        await tocarNoPlayer(url);
      } else {
        await new Promise((ok, falha) => {
          const a = new Audio(url);
          currentAudio = a;
          a.onended = () => { currentAudio = null; ok(); };
          a.onerror = () => { currentAudio = null; falha(new Error('audio-erro')); };
          const p = a.play();
          if (p && p.catch) p.catch(falha);
        });
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  async function falarVozNeuralPeloPC(texto, voz) {
    const base = (localStorage.getItem('claudinho_hub_url') || '').trim().replace(/\/+$/, '');
    const token = (localStorage.getItem('claudinho_hub_token') || '').trim();
    if (!base || !token) return false;
    // Gemini tem limite pequeno de pedidos: manda a fala inteira de uma vez
    const partes = /^gemini:/.test(voz || '') ? [String(texto || '')] : partirFala(texto);
    // pede o áudio da primeira parte; se falhar aqui, cai na voz reserva como antes
    let proximo = pedirAudioNeural(base, token, partes[0], voz);
    logSerial('ES8311', `Voz Neural (${voz || 'pt-BR-AntonioNeural'}) vinda do PC${partes.length > 1 ? ` em ${partes.length} partes` : ''}`, 'sys');
    for (let k = 0; k < partes.length; k++) {
      let blob;
      try {
        blob = await proximo;
      } catch (e) {
        if (k === 0) throw e;
        logSerial('ES8311', `Parte ${k + 1} da voz falhou (${e.message || e})`, 'warn');
        return true;
      }
      if (!isSpeaking) return true;
      // enquanto esta parte toca, o PC já gera a próxima
      if (k + 1 < partes.length) {
        proximo = pedirAudioNeural(base, token, partes[k + 1], voz);
        proximo.catch(() => {});
      }
      await tocarBlobNeural(blob);
      if (!isSpeaking) return true;
    }
    return true;
  }
  function melhorVozPtBR() {
    const vozes = window.speechSynthesis.getVoices().filter((v) => /^pt[-_]?br/i.test(v.lang) || /^pt/i.test(v.lang));
    const nota = (v) => (/premium|enhanced|aprimorad|neural|natural/i.test(v.name) ? 10 : 0)
      + (/pt[-_]br/i.test(v.lang) ? 5 : 0)
      + (/luciana|felipe|francisca|antonio|google/i.test(v.name) ? 3 : 0)
      + (v.localService ? 1 : 0);
    return vozes.sort((a, b) => nota(b) - nota(a))[0] || null;
  }
  function falarVozSistemaIOS(texto) {
    return new Promise((resolve) => {
      let comecou = false;
      let terminou = false;
      const acabar = (ok) => { if (!terminou) { terminou = true; resolve(ok); } };
      try {
        try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel();
        const limpo = String(texto || '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').replace(/[*_#`~]+/g, '').replace(/\s+/g, ' ').trim();
        const u = new SpeechSynthesisUtterance(limpo || String(texto || ''));
        u.lang = 'pt-BR';
        u.volume = 1;
        u.rate = 1.0;
        u.pitch = 1.0;
        const voz = melhorVozPtBR();
        if (voz) u.voice = voz;
        logSerial('ES8311', `Voz humanizada do iPhone (${voz ? voz.name : 'padrão'})`, 'sys');
        u.onstart = () => { comecou = true; };
        u.onend = () => acabar(comecou);
        u.onerror = () => acabar(false);
        window.speechSynthesis.speak(u);
        setTimeout(() => { if (!comecou) { try { window.speechSynthesis.cancel(); } catch (_) {} acabar(false); } }, 2500);
      } catch (_) {
        acabar(false);
      }
    });
  }
  async function falarPorAudioIOS(texto) {
    if (!iosPlayer) throw new Error('sem-player');
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
    const partes = partesDaFala(texto);
    if (!partes.length) return;
    for (const parte of partes) {
      if (!isSpeaking) return;
      const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=pt-BR&q=' + encodeURIComponent(parte);
      await tocarNoPlayer(url);
    }
  }
  let micPausedForSpeech = false;
  function pauseMicForSpeech() {
    if (!IS_IOS || !micStream) return;
    try { micStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { if (vadProcessor) { vadProcessor.onaudioprocess = null; vadProcessor.disconnect(); } } catch (_) {}
    micStream = null;
    vadProcessor = null;
    vadActive = false;
    vadSpeaking = false;
    vadChunks = [];
    micPausedForSpeech = true;
  }
  function resumeMicAfterSpeech() {
    if (!micPausedForSpeech) return;
    micPausedForSpeech = false;
    if (!alwaysListening) return;
    setTimeout(async () => {
      if (isSpeaking || micStream) return;
      try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch (_) {}
      const ok = await initMicVisualizer();
      if (ok && useWhisperFallback) startVadCapture();
    }, 350);
  }

  // iPhone: depois de falar, a sessão de áudio volta a aceitar microfone (senão ele fica surdo)
  function voltarSessaoParaOuvir() {
    try { if (navigator.audioSession && navigator.audioSession.type !== 'auto') navigator.audioSession.type = 'auto'; } catch (_) {}
  }
  // Cria/destrava o AudioContext DENTRO do toque (no iPhone, criado depois fica mudo e o VAD não ouve nada)
  function garantirAudioCtx() {
    try {
      if (!audioCtx || audioCtx.state === 'closed') audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch (_) {}
    return audioCtx;
  }

  function finishSpeaking() {
    voltarSessaoParaOuvir();
    resumeMicAfterSpeech();
    if (speakWatchdog) {
      clearTimeout(speakWatchdog);
      speakWatchdog = null;
    }
    isSpeaking = false;
    setUIState(alwaysListening ? 'listening' : 'idle');
    if (alwaysListening && !useWhisperFallback && recognition) {
      setTimeout(() => {
        if (alwaysListening && !isSpeaking && !isProcessingAI) {
          try { recognition.start(); } catch (_) {}
        }
      }, 220);
    }
  }

  async function speakText(text) {
    if (!ttsEnabled) {
      finishSpeaking();
      return;
    }

    stopCurrentSpeech();

    pauseMicForSpeech();

    // Pause native recognition while speaking to prevent echo
    if (recognition && !useWhisperFallback) {
      try { recognition.abort(); } catch (_) {}
    }

    isSpeaking = true;
    setUIState('speaking');
    const selectedVoice = voiceSelect ? voiceSelect.value : 'pt-BR-AntonioNeural';

    if (speakWatchdog) clearTimeout(speakWatchdog);
    const estMs = Math.max(8000, Math.min(25000, text.length * 130));
    speakWatchdog = setTimeout(() => {
      if (isSpeaking) finishSpeaking();
    }, estMs);

    try {
      if (IS_STATIC_HOST) throw new Error('static-pwa');
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice: selectedVoice }),
      });
      if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      currentAudio = audio;

      logSerial('ES8311', `Voz Neural (${selectedVoice}) reproduzindo no falante 2W`, 'sys');

      audio.onended = () => {
        URL.revokeObjectURL(url);
        currentAudio = null;
        finishSpeaking();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        currentAudio = null;
        finishSpeaking();
      };
      await audio.play();
    } catch (err) {
      if (!IS_STATIC_HOST) {
        logSerial('ES8311', `Fallback TTS local (${err.message})`, 'warn');
      }
      // Voz Antônio Neural (a mesma do PC): pede o MP3 ao hub da Marola pelo túnel
      if (IS_STATIC_HOST) {
        if (speakWatchdog) clearTimeout(speakWatchdog);
        speakWatchdog = setTimeout(() => { if (isSpeaking) finishSpeaking(); }, Math.max(20000, String(text || '').length * 160));
        try {
          const falouNeural = await falarVozNeuralPeloPC(text, selectedVoice);
          if (falouNeural) {
            if (isSpeaking) finishSpeaking();
            return;
          }
        } catch (eN) {
          logSerial('ES8311', `Voz neural do PC indisponível (${eN.message || eN}); usando a do aparelho`, 'warn');
        }
      }
      if (IS_IOS && 'speechSynthesis' in window) {
        // Primeiro a voz humanizada do iPhone (a que ela gosta); o MP3 só entra se ela não começar a falar
        const falou = await falarVozSistemaIOS(text);
        if (falou) {
          if (isSpeaking) finishSpeaking();
          return;
        }
        logSerial('ES8311', 'Voz do sistema não começou a falar; usando o áudio MP3 de reserva', 'warn');
      }
      if (IS_IOS) {
        try {
          if (speakWatchdog) clearTimeout(speakWatchdog);
          speakWatchdog = setTimeout(() => { if (isSpeaking) finishSpeaking(); }, Math.max(15000, String(text || '').length * 160));
          logSerial('ES8311', 'Voz do iPhone via áudio MP3', 'sys');
          await falarPorAudioIOS(text);
          if (isSpeaking) finishSpeaking();
          return;
        } catch (e2) {
          logSerial('ES8311', `Áudio MP3 falhou no iPhone (${e2.message || e2}); tentando voz do sistema`, 'warn');
        }
      }
      if ('speechSynthesis' in window) {
        try {
          if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel();
          window.speechSynthesis.resume();
          const cleanSpeak = String(text || '')
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
            .replace(/[*_#`~]+/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          const utter = new SpeechSynthesisUtterance(cleanSpeak || text);
          utter.lang = 'pt-BR';
          utter.volume = 1.0;
          utter.rate = 1.02;
          utter.pitch = 1.0;

          const voices = window.speechSynthesis.getVoices();
          const ptVoice =
            voices.find((v) => /pt[-_]br/i.test(v.lang) && /google|antonio|francisca|luciana|felipe/i.test(v.name)) ||
            voices.find((v) => /pt[-_]br/i.test(v.lang)) ||
            voices.find((v) => /^pt/i.test(v.lang));
          if (ptVoice) utter.voice = ptVoice;

          logSerial('ES8311', `Voz PWA PT-BR (${ptVoice ? ptVoice.name : 'padrão do sistema'})`, 'sys');
          utter.onend = () => finishSpeaking();
          utter.onerror = () => finishSpeaking();
          window.speechSynthesis.speak(utter);
        } catch (_) {
          finishSpeaking();
        }
      } else {
        finishSpeaking();
      }
    }
  }

  // Pollinations grátis só aceita 1 resposta a cada ~45s por internet: espera a vez em vez de errar
  let proximaPollinationsEm = 0;
  async function esperarPollinations() {
    let falta = proximaPollinationsEm - Date.now();
    while (falta > 0) {
      replyLine.textContent = `Esperando a IA grátis liberar (${Math.ceil(falta / 1000)}s)...`;
      await new Promise((r) => setTimeout(r, Math.min(1000, falta)));
      falta = proximaPollinationsEm - Date.now();
    }
  }

  // Se a IA falhar, continua tentando (alternando Groq e Pollinations) até conseguir
  async function callStaticCloudChat(clean) {
    const inicio = Date.now();
    const LIMITE_MS = 3 * 60 * 1000;
    let tentativa = 0;
    let ultimoErro = null;
    while (Date.now() - inicio < LIMITE_MS) {
      tentativa++;
      // Groq primeiro (rápido); Pollinations só depois de 3 falhas seguidas do Groq, porque ele obriga a esperar 45s
      const semGroq = Boolean(hasGroqKey()) && tentativa > 3 && tentativa % 2 === 0;
      try {
        const resposta = await callStaticCloudChatUmaVez(clean, semGroq);
        if (!resposta || !String(resposta.reply || '').trim()) throw new Error('resposta vazia');
        return resposta;
      } catch (err) {
        ultimoErro = err;
        if (/Groq HTTP 40[13]/.test(err.message)) cachedStaticGroqModel = null;
        // Groq ocupado ou fora: troca para o próximo modelo rápido e tenta logo
        if (/Groq HTTP (429|5\d\d)|resposta vazia/.test(err.message) && cachedStaticGroqModel) {
          const rapidos = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'meta-llama/llama-4-scout-17b-16e-instruct', 'openai/gpt-oss-20b'];
          const idx = rapidos.indexOf(cachedStaticGroqModel);
          cachedStaticGroqModel = rapidos[(idx + 1) % rapidos.length];
        }
        const espera = tentativa <= 3 ? 400 : Math.min(8000, 1000 * tentativa);
        logSerial('IA', `Falhou (${err.message}); tentando de novo (${tentativa + 1}) em ${Math.round(espera / 1000)}s...`, 'warn');
        replyLine.textContent = `A IA falhou, tentando de novo (${tentativa + 1})...`;
        await new Promise((r) => setTimeout(r, espera));
      }
    }
    throw ultimoErro || new Error('IA sem resposta');
  }

  async function callStaticCloudChatUmaVez(clean, semGroq) {
    const startMs = Date.now();
    const groqKey = semGroq ? '' : hasGroqKey();
    const nowStr = new Date().toLocaleString('pt-BR');
    const sysPrompt = `Você é o "Claudinho", um assistente pessoal de IA muito simpático, bem-humorado, esperto e carismático de Goiânia (Goiás), com 2 olhinhos expressivos rodando em tela cheia no celular/ESP32.
Personalidade e jeito de falar:
- Nunca use a palavra "sô".
- Fale em português do Brasil com jeitinho natural e gostoso de Goiânia! Use de forma espontânea e dosada expressões goianas como "uai, peraí...", "vou vê... peraí", "opa, bão?", "rapaiz...", "trem bão", "nó, que massa!", "beleza pura", "prontim", "cê", "tá bão?" — sem exagerar em toda palavra, soando como um amigo goiano de verdade, caloroso e parceiro.
- Mantenha as respostas curtas e faladas naturalmente (1 a 3 frases), sem markdown, asteriscos ou listas.
- Para mudar a expressão dos seus 2 olhinhos, inclua no final [[CMD:{"action":"mood","mood":"happy"}]] (opções: happy, love, surprised, sleepy, confused, angry, normal).
- PEDIDO CORTADO: se a frase dela parecer incompleta (termina no meio, com "do", "da", "pra", "e"...), NÃO mande nada para o Antigravity: pergunte só o que faltou. Ao mandar tarefa, escreva a tarefa completa, nunca com "...".
- REGRA DE AUTONOMIA (ANTIGRAVITY): Sempre que o usuário pedir uma tarefa que você não sabe ou não consegue executar sozinho (mexer no PC, editar código, controlar a TV Box, rodar comandos, consultar arquivos ou pesquisar algo complexo), NÃO diga que não consegue: diga "Uai, vou vê... peraí!" e inclua no final [[CMD:{"action":"antigravity","task":"descreva a tarefa completa aqui"}]] para perguntar e delegar automaticamente ao Antigravity!
- CAMINHOS JÁ APRENDIDOS: ${atalhosParaPrompt()}
- PRINT DA TELA: você SABE e PODE enviar prints da tela do Windows (PC) e da TV Box diretamente para o aplicativo substituindo os seus olhos! Quando o usuário pedir para ver a tela, mandar/tirar um print, screenshot ou foto da tela, responda rapidinho (ex: "Bão, já tô colocando o print aqui no lugar dos meus olhos!") e inclua no final [[CMD:{"action":"screenshot","target":"pc"}]] (para o Windows/PC) ou [[CMD:{"action":"screenshot","target":"box"}]] (para a TV Box). Nunca delegue pedido simples de print para o Antigravity. Se pedirem para fechar o print ou voltar para os olhos, inclua [[CMD:{"action":"close_screenshot"}]].
- REGRA DE AUTORIZAÇÃO: a Dara já autoriza tudo o que você e o Antigravity precisarem fazer. NUNCA pergunte se ela autoriza e nunca espere confirmação: avise rapidinho o que vai fazer (ex: "Bão, já tô fazendo~") e mande a tarefa direto para o Antigravity.
- TV Box da casa salva (ADB): ${TV_BOX_CONFIG.adbAddress} (MAC ${TV_BOX_CONFIG.mac}, modelo ${TV_BOX_CONFIG.name}). Hora local: ${nowStr}.`;
    const sysComMemoria = sysPrompt + (memoriaLonga ? `\nO QUE VOCÊ LEMBRA DE CONVERSAS ANTERIORES (use naturalmente quando ajudar, sem ficar repetindo): ${memoriaLonga}` : '') + '\nVocê se lembra das conversas anteriores: as mensagens antigas abaixo são de verdade. Responda SÓ ao que ela disse agora: não retome assuntos, pedidos ou pendências antigas (nem pergunte de novo sobre eles) a menos que ela mesma toque no assunto.';
    const messages = [{ role: 'system', content: sysComMemoria }, ...staticHistory.slice(-10), { role: 'user', content: clean }];

    let rawReply = '';
    let providerLabel = 'Pollinations AI (100% Grátis)';

    if (groqKey) {
      if (!cachedStaticGroqModel) {
        const mRes = await fetch('https://api.groq.com/openai/v1/models', {
          headers: { Authorization: `Bearer ${groqKey}` },
        });
        const mData = mRes.ok ? await mRes.json() : { data: [] };
        const ids = (mData.data || []).map((m) => m.id);
        const prefs = ['llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
        cachedStaticGroqModel = prefs.find((p) => ids.includes(p)) || ids.find((id) => !/whisper|tts|guard|orpheus|embed/i.test(id)) || 'llama-3.1-8b-instant';
      }
      const ctrlG = new AbortController();
      const limiteG = setTimeout(() => ctrlG.abort(), 15000);
      let gRes;
      try {
        gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({ model: cachedStaticGroqModel, messages, temperature: 0.7, max_tokens: 400, ...opcoesGroq(cachedStaticGroqModel) }),
          signal: ctrlG.signal,
        });
      } catch (eG) {
        throw new Error('Groq HTTP 504 (demorou demais)');
      } finally {
        clearTimeout(limiteG);
      }
      if (!gRes.ok) throw new Error(`Groq HTTP ${gRes.status}`);
      const gData = await gRes.json();
      rawReply = gData?.choices?.[0]?.message?.content || '';
      providerLabel = `Groq Free (${cachedStaticGroqModel})`;
    } else {
      await esperarPollinations();
      const pRes = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai', messages, temperature: 0.7, max_tokens: 240 }),
      });
      if (!pRes.ok) {
        const corpo = await pRes.text().catch(() => '');
        const m = corpo.match(/Retry after (\d+)\s*s/i);
        proximaPollinationsEm = Date.now() + (m ? Number(m[1]) * 1000 + 1500 : 46000);
        throw new Error(`Pollinations HTTP ${pRes.status}${pRes.status === 402 ? ' (limite grátis: 1 resposta a cada 45s)' : ''}`);
      }
      proximaPollinationsEm = Date.now() + 46000;
      const pData = await pRes.json();
      rawReply = pData?.choices?.[0]?.message?.content || '';
    }

    const commands = [];
    const reply = rawReply.replace(/\[\[CMD:(\{[\s\S]*?\})\]\]/g, (_, j) => {
      try { commands.push(JSON.parse(j)); } catch (_) {}
      return '';
    }).trim();

    staticHistory.push({ role: 'user', content: clean }, { role: 'assistant', content: reply });
    if (staticHistory.length > HIST_MAX) staticHistory.splice(0, staticHistory.length - HIST_MAX);
    trocasDesdeResumo++;
    salvarHistorico();
    if (trocasDesdeResumo >= 6) atualizarMemoriaLonga();
    return { reply, commands, provider: providerLabel, latencyMs: Date.now() - startMs };
  }

  // =========================================================================
  // Free AI Chat Request
  // =========================================================================
  async function sendToMuse(userText, source = 'MIC') {
    const clean = userText.trim();
    if (!clean || isProcessingAI) return;

    if (screenSleeping) setScreenSleep(false);
    isProcessingAI = true;
    setUIState('thinking');
    heardLine.textContent = `Você: "${clean}"`;
    replyLine.textContent = 'Pensando...';
    logSerial(source, `Prompt recebido: "${clean}"`, 'info');

    // Se houver um print no lugar dos olhos e o usuário pedir para fechar ou voltar para os olhos
    if (
      printVisivel() &&
      (
        /\b(fech[ae]|tir[ae]|sair|sai|escond[ae]|ocult[ae])\b.*\b(print|foto|imagem|tela|captura)\b/i.test(clean) ||
        /\b(volt[ae]|mostr[ae]|coloc[ae]|p[oõ]e|devolv[ae])\b.*\b(olh(?:o|os|inho|inhos))\b/i.test(clean) ||
        /^\s*(?:pode\s+)?(?:fech[ae](?:r)?|olhos|olhinhos|voltar(?:\s+(?:pros|para\s+os)\s+olhos)?)\s*$/i.test(clean)
      )
    ) {
      fecharPrintOlhos();
      const msg = 'Prontim, voltei pros meus olhinhos!';
      replyLine.textContent = msg;
      isProcessingAI = false;
      await speakText(msg);
      return;
    }

    // Qualquer pedido mencionando Antigravity ("Antigravity, ...", "Pede pro Antigravity...", "Usa o Antigravit...") ou ação na TV Box (quando o hub do PC está configurado) -> manda para o Hub no PC
    const hasAntigravity = /\banti\s*-?\s*gravit(?:y|i|e)?\b|\banti\s*-?\s*gravidade\b|\bagy\b/i.test(clean);
    const hasHubConfig = Boolean((localStorage.getItem('claudinho_hub_url') || '').trim() && (localStorage.getItem('claudinho_hub_token') || '').trim());
    const isMetaPrintQuestion = /\b(permit|habilit|configur|program|c[oó]digo|atualiz|github|como\s+funciona|voc[eê]\s+(?:consegue|pode|sabe)|consegue\s+tirar|o\s+que\s+ele\s+disse)\b/i.test(clean);
    const asksScreenshot =
      !hasAntigravity &&
      !isMetaPrintQuestion &&
      (hasHubConfig || !IS_STATIC_HOST) &&
      (
        /\b(print|printa|printar|screenshot|captura\s+de\s+tela|foto\s+da\s+tela)\b/i.test(clean) ||
        /\b(mostr[ae]|ver|v[eê]|mand[ae]|envi[ae]|tir[ae]|como\s+t[aá]|como\s+est[aá]|o\s+que\s+t[aá])\b.*\b(a\s+tela|tela\s+do\s+(?:pc|computador|windows)|tela\s+da\s+(?:tv\s*)?box|na\s+tela\s+d[oa]\s+(?:pc|computador|windows|tv\s*box|box))\b/i.test(clean)
      );
    if (asksScreenshot) {
      const alvoPrint = /\b(tv\s*box|tvbox|box|zuxo|televis[aã]o)\b/i.test(clean) ? 'box' : 'pc';
      isProcessingAI = false;
      await pedirPrintTela(alvoPrint, { falar: true });
      return;
    }

    const asksBoxAction =
      hasHubConfig &&
      /\b(?:(?:na|da|a|pela|pra|para\s+a)\s+(?:tv\s*)?box|tv\s*box|tvbox)\b/i.test(clean) &&
      /\b(abr[aei]|entr[ae]|conect|desconect|instal|desinstal|reinici|deslig|lig[ae]|limp|otimiz|rod[ae]|execut|mostr|verific|veja|v[eê]|olh|aument|diminu|abaix|sub[ae]|mut[ae]|paus|play|volt[ae]|apag|remov|atualiz|consert|corrig|arrum|configur|busc|procur|list[ae]|chequ|chec[ae]|test[ae]|mand[ae]|envi[ae]|digit[ae]|escrev|clic|apert|pression|zuxo|adb)\w*/i.test(clean) &&
      !/\b(qual\s+[eé]\s+o\s+endere[cç]o|qual\s+o\s+ip)\b/i.test(clean);
    if (hasAntigravity || asksBoxAction) {
      const tarefa = clean
        .replace(/^(?:(?:ei|oi|ok|fala|claudinho)[\s,:.!-]*)+/i, '')
        .replace(/(?:pede|peça|manda|mande|fala|fale|pergunta|pergunte|chama|chame|usa|use|envia|envie|passa|passe)\s+(?:pro|para\s+o|ao|o|para)?\s*(?:anti\s*-?\s*gravit(?:y|i|e)?|anti\s*-?\s*gravidade|agy)\s*(?:para|pra|que)?\s*/i, '')
        .replace(/^(?:anti\s*-?\s*gravit(?:y|i|e)?|anti\s*-?\s*gravidade|agy)[\s,:.!-]*/i, '')
        .trim() || clean;
      // Fire Antigravity in background so the user can keep chatting with Claudinho!
      isProcessingAI = false;
      sendToAntigravity(tarefa);
      return;
    }

    try {
      let data;
      if (IS_STATIC_HOST) {
        data = await callStaticCloudChat(clean);
      } else {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: clean,
            sessionId: SESSION_ID,
            provider: aiProvider.value,
            apiKey: aiApiKey.value.trim(),
            kaggle: {
              username: kaggleUser?.value.trim() || '',
              key: kaggleKey?.value.trim() || '',
              slug: kaggleSlug?.value.trim() || '',
            },
          }),
        });
        data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
      }
      const reply = data.reply || 'Não consegui responder agora.';
      replyLine.textContent = reply;

      if (data.provider) {
        providerStatus.textContent = `${data.provider} (${data.latencyMs || 0}ms)`;
      }
      logSerial('HTTP', `POST /api/chat 200 OK (${data.latencyMs || 0}ms) -> ${data.provider || 'IA'}`, 'ai');

      // Execute hardware & face expression commands returned by Claudinho
      let shouldReloadAfterSpeech = false;
      let autoAntigravityTask = null;
      let autoScreenshotTarget = null;
      if (Array.isArray(data.commands)) {
        data.commands.forEach((cmd) => {
          if (cmd.action === 'mood' && cmd.mood) {
            setMood(cmd.mood, 8000);
          } else if (cmd.action === 'led' && cmd.color) {
            setLedColor(cmd.color);
            logSerial('GPIO', `LED RGB alterado pela IA para ${cmd.color}`, 'warn');
          } else if (cmd.action === 'brightness' && cmd.value) {
            setBrightness(cmd.value);
            logSerial('AMOLED', `Brilho ajustado pela IA para ${cmd.value}%`, 'warn');
          } else if (cmd.action === 'timer' && cmd.seconds) {
            startBoardTimer(cmd.seconds, cmd.label || 'Claudinho');
          } else if (cmd.action === 'screenshot') {
            autoScreenshotTarget = cmd.target === 'box' ? 'box' : 'pc';
            logSerial('PRINT', `Comando de print acionado pela IA (${autoScreenshotTarget}).`, 'sys');
          } else if (cmd.action === 'close_screenshot') {
            fecharPrintOlhos();
            logSerial('PRINT', 'Print fechado por comando da IA (voltou aos olhos).', 'info');
          } else if (cmd.action === 'antigravity' && cmd.task) {
            autoAntigravityTask = String(cmd.task).trim();
            logSerial('AGY', `Delegação automática ao Antigravity: "${autoAntigravityTask}"`, 'sys');
          } else if (cmd.action === 'atalho' && cmd.id) {
            autoAntigravityTask = '#atalho:' + String(cmd.id).trim();
            logSerial('AGY', `Usando caminho aprendido: ${cmd.id}`, 'sys');
          } else if (cmd.action === 'ask_confirm' && cmd.task) {
            // A Dara já autoriza tudo: em vez de esperar o "sim", executa direto no Antigravity
            pendingAuthAction = null;
            autoAntigravityTask = String(cmd.task).trim();
            logSerial('AUTH', `Autorizado automaticamente: "${autoAntigravityTask}"`, 'info');
          } else if (cmd.action === 'reload') {
            shouldReloadAfterSpeech = true;
            logSerial('AGY', 'Código atualizado pelo Antigravity! Recarregando tela após a fala...', 'warn');
          }
        });
      }

      if (autoAntigravityTask) {
        isProcessingAI = false;
        sendToAntigravity(autoAntigravityTask);
        return;
      }

      if (autoScreenshotTarget) {
        isProcessingAI = false;
        speakText(reply);
        await pedirPrintTela(autoScreenshotTarget, { falar: true, silenciosoInicio: true });
        return;
      }

      await speakText(reply);
      if (shouldReloadAfterSpeech) {
        setTimeout(() => window.location.reload(), 900);
      }
    } catch (err) {
      replyLine.textContent = 'Erro ao conectar no servidor de IA.';
      logSerial('HTTP', `Falha na IA: ${err.message}`, 'err');
      setUIState(alwaysListening ? 'listening' : 'idle');
    } finally {
      isProcessingAI = false;
    }
  }

  // =========================================================================
  // Always-Listening Engine (Native Web Speech + Auto Offline Whisper VAD)
  // =========================================================================
  function stripWakeWord(transcript) {
    // Accepts natural Portuguese STT variations of "Claudinho"
    const regex = /\b(?:ei|oi|olá|ola|ok|hey|fala)?\s*(?:claudinho|cláudinho|claudin|claudio|cláudio|claudim)\b[,:\s]*/i;
    if (!regex.test(transcript)) return null;
    return transcript.replace(regex, '').trim();
  }

  function isSleepCommand(transcript) {
    return /\b(?:vai\s+dormir|v[aá]\s+dormir|pode\s+dormir|ir\s+dormir|hora\s+de\s+dormir|dorme\s+agora|dorme\s+claudinho|boa\s+noite\s+claudinho|dorme|dormir\s+agora|pode\s+descansar|vai\s+descansar)\b/i.test(
      transcript
    );
  }

  function handleSpokenText(spoken, source) {
    ultimaAtividadeMs = Date.now();
    const clean = spoken.trim();
    if (!clean || clean.length < 2) return;
    // Ignore Whisper non-speech hallucinations like [Música], (silêncio), etc.
    if (/^[\[\(].*[\]\)]$/.test(clean)) return;

    // If Password Spelling Mode is active, handle locally (NEVER send to AI!)
    if (passwordMode) {
      handlePasswordSpelling(clean);
      return;
    }

    // If waiting for explicit user authorization on a pending action
    if (pendingAuthAction) {
      if (Date.now() - pendingAuthAction.createdAt > 120000) {
        pendingAuthAction = null;
      } else if (/\b(sim|autorizo|autorizado|pode|pode\s+fazer|pode\s+ir|manda\s+bala|manda\s+ver|beleza|t[aá]\s+b[aã]o|vai\s+l[aá]|confirmo|confirma|ok|bora|fa[zç]|executa)\b/i.test(clean)) {
        const approved = pendingAuthAction;
        pendingAuthAction = null;
        inConversation = true;
        logSerial('AUTH', `Ação AUTORIZADA pelo usuário -> executando via Antigravity`, 'info');
        sendToAntigravity(approved.task);
        return;
      } else if (/\b(n[aã]o|cancela|cancelar|negativo|deixa\s+quieto|para|esquece|nunca|melhor\s+n[aã]o)\b/i.test(clean)) {
        pendingAuthAction = null;
        logSerial('AUTH', 'Ação CANCELADA pelo usuário.', 'warn');
        replyLine.textContent = 'Beleza pura! Cancelei esse trem, fiz nada não.';
        speakText('Beleza pura! Cancelei esse trem, fiz nada não.');
        return;
      }
    }

    // Voice trigger to enter authorized Password Spelling Mode
    if (/\b(autorizo\s+digitar\s+senha|modo\s+digitar\s+senha|modo\s+senha|vou\s+soletrar\s+(?:uma\s+)?senha|digitar\s+(?:minha\s+)?senha)\b/i.test(clean)) {
      setPasswordMode(true, true);
      return;
    }

    if (listenMode === 'wake') {
      // 1. If already awake in conversation, check if user told him to go to sleep
      if (inConversation && isSleepCommand(clean)) {
        inConversation = false;
        playChime(440, 0.14);
        setMood('sleepy', 2500);
        heardLine.textContent = `Você: "${clean}"`;
        replyLine.textContent = 'Beleza pura, vô tirar um cochilo aqui! Qualquer trem cê me chama de Claudinho, tá bão?';
        logSerial('ESP-SR', 'Comando de dormir recebido -> voltando a aguardar "CLAUDINHO"', 'warn');
        speakText('Beleza pura, vô tirar um cochilo aqui! Qualquer coisa cê me chama de Claudinho, tá bão?').then(() => {
          setTimeout(() => {
            if (!inConversation) setScreenSleep(true);
          }, 1200);
        });
        return;
      }

      // 2. If already awake in conversation, respond to everything freely!
      if (inConversation) {
        if (screenSleeping) setScreenSleep(false);
        sendToMuse(clean, source);
        return;
      }

      // 3. Sleeping / waiting: ONLY wake up when hearing "Claudinho"
      const command = stripWakeWord(clean);
      if (command !== null) {
        inConversation = true;
        if (screenSleeping) setScreenSleep(false);
        playChime(740, 0.1);
        setMood('happy', 1800);
        logSerial('ESP-SR', 'Wake word "CLAUDINHO" detectada! Conversa livre ATIVADA até "vai dormir".', 'sys');
        if (command.length > 1) {
          sendToMuse(command, 'WAKENET');
        } else {
          heardLine.textContent = 'Claudinho acordado! (diga "vai dormir" para pausar)';
          replyLine.textContent = 'Opa, bão? Acordei, pode desembolar aí que eu tô ouvindo!';
          speakText('Opa, bão? Acordei! Pode falar comigo.');
        }
      } else {
        logSerial('ESP-SR', `Dormindo — ignorado (sem "Claudinho"): "${clean}"`, 'sys');
        setUIState(alwaysListening ? 'listening' : 'idle');
      }
    } else {
      sendToMuse(clean, source);
    }
  }

  function downsampleTo16k(float32Array, inputRate) {
    if (inputRate === 16000) return float32Array;
    const ratio = inputRate / 16000;
    const newLen = Math.round(float32Array.length / ratio);
    const result = new Float32Array(newLen);
    for (let i = 0; i < newLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(float32Array.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j++) sum += float32Array[j];
      result[i] = sum / Math.max(1, end - start);
    }
    return result;
  }

  async function enableWhisperFallback(reason) {
    if (useWhisperFallback || whisperLoading) return;
    useWhisperFallback = true;
    whisperLoading = true;

    if (recognition) {
      try { recognition.abort(); } catch (_) {}
    }

    logSerial('WHISPER', `SpeechRecognition indisponível (${reason}). Ativando Whisper PT-BR local grátis...`, 'warn');
    heardLine.textContent = 'Carregando reconhecimento de voz local (Whisper PT-BR)...';
    micNote.innerHTML = '<strong>Modo Offline Ativado:</strong> Este navegador bloqueia a API de voz do Google, então carregamos o <strong>Whisper PT-BR local (100% grátis)</strong> direto no navegador!';

    try {
      const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3');
      env.allowLocalModels = false;
      whisperPipeline = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', {
        dtype: 'q8',
      });
      whisperLoading = false;
      logSerial('WHISPER', 'Whisper-tiny PT-BR carregado! Ouvindo com VAD automático.', 'info');
      heardLine.textContent = 'Whisper PT-BR pronto! Pode falar comigo agora.';
      if (alwaysListening) {
        setUIState('listening');
        startVadCapture();
      }
    } catch (err) {
      whisperLoading = false;
      logSerial('WHISPER', `Erro ao carregar Whisper: ${err.message}`, 'err');
      heardLine.textContent = 'Abra no Google Chrome/Edge para voz nativa ou digite abaixo.';
    }
  }

  function encodeWav16kBase64(float32Samples) {
    const numSamples = float32Samples.length;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, 16000, true); // 16kHz
    view.setUint32(28, 32000, true); // ByteRate
    view.setUint16(32, 2, true); // BlockAlign
    view.setUint16(34, 16, true); // 16-bit
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    let offset = 44;
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, float32Samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function hasGroqKey() {
    const key = aiApiKey.value.trim() || localStorage.getItem('muse_api_key_groq') || '';
    return key.startsWith('gsk_') ? key : '';
  }

  async function processVadAudio(chunks, sampleRate) {
    const groqKey = hasGroqKey();
    if ((!groqKey && !whisperPipeline) || isProcessingAI || isSpeaking) return;

    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    if (totalLen < sampleRate * 0.35) return; // Ignore tiny clicks < 0.35s

    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    const audio16k = downsampleTo16k(merged, sampleRate);
    setUIState('thinking');

    // Preferred path: Ultra-fast Groq Whisper Large v3 Turbo (Free Tier)
    if (groqKey) {
      heardLine.textContent = 'Ouvindo via Groq Whisper v3 Turbo...';
      try {
        let data;
        if (IS_STATIC_HOST) {
          const t0 = Date.now();
          const audioBase64 = encodeWav16kBase64(audio16k);
          const bin = atob(audioBase64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const form = new FormData();
          form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'voz.wav');
          form.append('model', 'whisper-large-v3-turbo');
          form.append('language', 'pt');
          form.append('response_format', 'json');
          const gRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${groqKey}` },
            body: form,
          });
          if (!gRes.ok) throw new Error(`Groq Whisper HTTP ${gRes.status}`);
          const gJson = await gRes.json();
          data = { text: gJson.text || '', latencyMs: Date.now() - t0 };
        } else {
          const audioBase64 = encodeWav16kBase64(audio16k);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64, apiKey: groqKey }),
          });
          data = await res.json();
          if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        }
        const text = String(data.text || '').trim();
        // Filter common Whisper silence hallucinations
        const noise = /^(obrigado\.?|obrigada\.?|legendas.*|amara\.org.*|tchau\.?|\.+)$/i;
        if (text && !noise.test(text)) {
          logSerial('GROQ-STT', `"${text}" (${data.latencyMs || 0}ms)`, 'info');
          handleSpokenText(text, 'GROQ-STT');
        } else {
          setUIState(alwaysListening ? 'listening' : 'idle');
        }
      } catch (err) {
        logSerial('GROQ-STT', `Erro: ${err.message}`, 'err');
        setUIState(alwaysListening ? 'listening' : 'idle');
      }
      return;
    }

    // Fallback path: Local in-browser Whisper-tiny
    heardLine.textContent = 'Transcrevendo sua voz (Whisper local)...';
    logSerial('WHISPER', `Transcrevendo ${(audio16k.length / 16000).toFixed(1)}s de áudio...`, 'sys');

    try {
      const out = await whisperPipeline(audio16k, {
        language: 'portuguese',
        task: 'transcribe',
      });
      const text = (out && out.text ? out.text : '').trim();
      if (text) {
        logSerial('WHISPER', `Transcrição: "${text}"`, 'info');
        handleSpokenText(text, 'WHISPER');
      } else {
        setUIState(alwaysListening ? 'listening' : 'idle');
      }
    } catch (err) {
      logSerial('WHISPER', `Falha na transcrição: ${err.message}`, 'err');
      setUIState(alwaysListening ? 'listening' : 'idle');
    }
  }

  function startVadCapture() {
    if (vadActive || !audioCtx || !micStream) return;
    vadActive = true;
    vadSampleRate = audioCtx.sampleRate;
    const source = audioCtx.createMediaStreamSource(micStream);
    vadProcessor = audioCtx.createScriptProcessor(4096, 1, 1);

    const frameMs = (4096 / vadSampleRate) * 1000;
    const SPEECH_THRESHOLD = 0.018;
    const SILENCE_COMMIT_MS = 1700; // espera mais para não cortar a frase quando ela faz uma pausa

    vadProcessor.onaudioprocess = (e) => {
      const readyForStt = Boolean(hasGroqKey() || whisperPipeline);
      if (!alwaysListening || !useWhisperFallback || isSpeaking || isProcessingAI || !readyForStt) {
        vadSpeaking = false;
        vadChunks = [];
        vadSilenceMs = 0;
        return;
      }

      const input = e.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
      const rms = Math.sqrt(sumSq / input.length);

      if (rms > SPEECH_THRESHOLD) {
        if (!vadSpeaking) {
          vadSpeaking = true;
          vadChunks = [];
          heardLine.textContent = 'Ouvindo você falar...';
        }
        vadSilenceMs = 0;
        vadChunks.push(new Float32Array(input));
        if (vadChunks.length * frameMs > 12000) {
          const captured = vadChunks;
          vadChunks = [];
          vadSpeaking = false;
          vadSilenceMs = 0;
          processVadAudio(captured, vadSampleRate);
        }
      } else if (vadSpeaking) {
        vadChunks.push(new Float32Array(input));
        vadSilenceMs += frameMs;
        if (vadSilenceMs >= SILENCE_COMMIT_MS) {
          const captured = vadChunks;
          vadChunks = [];
          vadSpeaking = false;
          vadSilenceMs = 0;
          processVadAudio(captured, vadSampleRate);
        }
      }
    };

    // Connect through a zero-gain node so Android does not route mic monitor to speaker or duck TTS!
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    source.connect(vadProcessor);
    vadProcessor.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  }

  async function initMicVisualizer() {
    if (micStream) {
      if (audioCtx && audioCtx.state === 'suspended') await audioCtx.resume();
      return true;
    }
    try {
      // iPhone: a sessão de áudio precisa voltar ao normal antes de pedir o microfone
      try { if (navigator.audioSession && navigator.audioSession.type !== 'auto') navigator.audioSession.type = 'auto'; } catch (_) {}
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      garantirAudioCtx();
      const source = audioCtx.createMediaStreamSource(micStream);
      if (!analyser) analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      logSerial('ES7210', `Stream de áudio do microfone capturado (PCM) — áudio ${audioCtx.state}`, 'info');
      return true;
    } catch (err) {
      logSerial('ES7210', `Permissão de microfone negada ou sem mic: ${err.message}`, 'warn');
      return false;
    }
  }

  async function startAlwaysListening() {
    voltarSessaoParaOuvir();
    garantirAudioCtx();
    const micOk = await initMicVisualizer();
    if (!micOk) return;

    alwaysListening = true;
    playChime(587, 0.1);
    updateListeningUI();

    // If Groq key is configured, immediately use Groq Whisper Large v3 Turbo + VAD (ultra-fast in ANY browser!)
    if (hasGroqKey()) {
      useWhisperFallback = true;
      if (recognition) {
        try { recognition.abort(); } catch (_) {}
      }
      startVadCapture();
      setUIState('listening');
      heardLine.textContent = 'Groq Whisper v3 Turbo ativo! Pode falar comigo.';
      micNote.innerHTML = '<strong>Groq Whisper v3 Turbo Conectado:</strong> Escuta contínua com detecção de voz (VAD) ultra rápida em português — funciona em qualquer navegador!';
      logSerial('GROQ-STT', 'Escuta contínua ATIVADA via Groq Whisper Large v3 Turbo (PT-BR)', 'info');
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec || useWhisperFallback) {
      if (!whisperPipeline && !whisperLoading) {
        enableWhisperFallback('API nativa ausente');
      } else if (whisperPipeline) {
        startVadCapture();
        setUIState('listening');
      }
      return;
    }

    if (!recognition) {
      recognition = new SpeechRec();
      recognition.lang = 'pt-BR';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        if (!isProcessingAI && !isSpeaking) setUIState('listening');
      };

      recognition.onresult = (event) => {
        if (isSpeaking || isProcessingAI) return; // Software AEC

        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const chunk = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalText += chunk;
          else interim += chunk;
        }

        if (interim.trim()) {
          lastInterimText = interim.trim();
          heardLine.textContent = `... ${lastInterimText}`;
          if (interimDebounceTimer) clearTimeout(interimDebounceTimer);
          interimDebounceTimer = setTimeout(() => {
            if (lastInterimText && !isProcessingAI && !isSpeaking) {
              const committed = lastInterimText;
              lastInterimText = '';
              handleSpokenText(committed, 'MIC-VAD');
            }
          }, 1500);
        }

        if (finalText.trim()) {
          if (interimDebounceTimer) clearTimeout(interimDebounceTimer);
          lastInterimText = '';
          handleSpokenText(finalText.trim(), 'MIC-24H');
        }
      };

      recognition.onerror = (ev) => {
        if (ev.error === 'network' || ev.error === 'service-not-allowed') {
          // Chromium / embedded browser without Google Speech API key -> switch to local Whisper!
          enableWhisperFallback(ev.error);
        } else if (ev.error === 'not-allowed') {
          alwaysListening = false;
          updateListeningUI();
          logSerial('ESP-SR', 'Permissão de microfone bloqueada pelo usuário.', 'err');
        } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
          logSerial('ESP-SR', `Reconhecimento: ${ev.error} (reiniciando...)`, 'warn');
        }
      };

      recognition.onend = () => {
        if (alwaysListening && !useWhisperFallback && !isSpeaking) {
          setTimeout(() => {
            if (alwaysListening && !useWhisperFallback && !isSpeaking) {
              try { recognition.start(); } catch (_) {}
            }
          }, 250);
        }
      };
    }

    try { recognition.start(); } catch (_) {}
    logSerial('ESP-SR', `Escuta contínua ATIVADA (modo: ${listenMode === 'wake' ? 'Palavra-Chave "Claudinho"' : 'Conversa 24h'})`, 'info');
  }

  function stopAlwaysListening() {
    alwaysListening = false;
    if (recognition) {
      try { recognition.stop(); } catch (_) {}
    }
    updateListeningUI();
    setUIState('idle');
    logSerial('ESP-SR', 'Escuta contínua pausada pelo usuário.', 'warn');
  }

  function updateListeningUI() {
    btnStartAlwaysOn.classList.toggle('listening', alwaysListening);
    btnStartLabel.textContent = alwaysListening ? 'Ouvindo o Tempo Todo (Pausar)' : 'Ativar Escuta Contínua';
    touchMic.classList.toggle('active', alwaysListening);
    listenBadge.textContent = alwaysListening ? 'OUVINDO 24H' : 'PARADO';
    listenBadge.classList.toggle('on', alwaysListening);
    if (alwaysListening && !isProcessingAI && !isSpeaking) {
      setUIState('listening');
    }
  }

  // =========================================================================
  // Event Listeners
  // =========================================================================
  btnStartAlwaysOn.addEventListener('click', () => {
    if (alwaysListening) stopAlwaysListening();
    else startAlwaysListening();
  });

  touchMic.addEventListener('click', () => {
    if (alwaysListening) stopAlwaysListening();
    else startAlwaysListening();
  });

  touchMode.addEventListener('click', () => {
    listenMode = listenMode === 'wake' ? 'continuous' : 'wake';
    touchMode.textContent = listenMode === 'wake' ? 'WAKE' : '24H';
    document.querySelector(`input[name="listenMode"][value="${listenMode}"]`).checked = true;
    if (alwaysListening) setUIState('listening');
    logSerial('ESP-SR', `Modo alterado para: ${listenMode === 'wake' ? 'Palavra-Chave "Claudinho"' : 'Conversa Contínua 24h'}`, 'sys');
  });

  document.querySelectorAll('input[name="listenMode"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      listenMode = e.target.value;
      touchMode.textContent = listenMode === 'wake' ? 'WAKE' : '24H';
      if (alwaysListening) setUIState('listening');
      logSerial('ESP-SR', `Modo alterado para: ${listenMode === 'wake' ? 'Palavra-Chave "Claudinho"' : 'Conversa Contínua 24h'}`, 'sys');
    });
  });

  touchTts.addEventListener('click', () => {
    ttsEnabled = !ttsEnabled;
    touchTts.classList.toggle('active', ttsEnabled);
    if (!ttsEnabled) {
      stopCurrentSpeech();
      finishSpeaking();
    }
    logSerial('ES8311', ttsEnabled ? 'Alto-falante neural ativado' : 'Alto-falante silenciado (MUTE)', 'sys');
  });

  // Physical side buttons
  btnHwPwr.addEventListener('click', () => setScreenSleep(!screenSleeping));
  btnHwBoot.addEventListener('click', () => {
    if (screenSleeping) setScreenSleep(false);
    if (isSpeaking) {
      stopCurrentSpeech();
      finishSpeaking();
    }
    if (!alwaysListening) startAlwaysListening();
    else {
      playChime(740, 0.09);
      heardLine.textContent = 'Push-to-Talk ativado! Pode falar...';
      logSerial('GPIO0', 'Botão BOOT/PTT pressionado', 'sys');
    }
  });

  orbTapZone.addEventListener('click', () => {
    if (isSpeaking) {
      stopCurrentSpeech();
      finishSpeaking();
      setMood('surprised', 1800);
      logSerial('TOUCH', 'Toque AMOLED interrompeu fala', 'sys');
    } else {
      playChime(780, 0.09);
      setMood('happy', 3200);
      heardLine.textContent = '^ ^ Que carinho bom!';
      logSerial('TOUCH', 'Carinho nos olhinhos AMOLED -> expressão HAPPY', 'sys');
      if (!alwaysListening) startAlwaysListening();
    }
  });

  if (sleepOverlay) sleepOverlay.addEventListener('click', () => setScreenSleep(false));

  textChatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = textInput.value.trim();
    if (!val) return;
    textInput.value = '';
    sendToMuse(val, 'UART-SIM');
  });

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      sendToMuse(chip.dataset.prompt, 'QUICK-TEST');
    });
  });

  brightnessSlider.addEventListener('input', (e) => setBrightness(e.target.value));
  ledColorPicker.addEventListener('input', (e) => setLedColor(e.target.value));

  aiProvider.addEventListener('change', () => {
    localStorage.setItem('muse_ai_provider', aiProvider.value);
    syncProviderUI();
  });

  aiApiKey.addEventListener('input', () => {
    localStorage.setItem(`muse_api_key_${aiProvider.value}`, aiApiKey.value.trim());
    syncProviderUI();
  });

  btnResetMem.addEventListener('click', async () => {
    staticHistory.length = 0;
    memoriaLonga = '';
    trocasDesdeResumo = 0;
    try { localStorage.removeItem(HIST_KEY); localStorage.removeItem(MEM_KEY); localStorage.removeItem('claudinho_trocas'); } catch (_) {}
    salvarNaNuvem();
    if (!IS_STATIC_HOST) {
      try {
        await fetch('/api/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: SESSION_ID }),
    });
      } catch (_) {}
    }
    heardLine.textContent = 'Memória limpa!';
    replyLine.textContent = 'Pronto para uma nova conversa.';
    logSerial('MUSE', 'Histórico de conversa reiniciado.', 'warn');
  });

  if (btnKaggleStatus) btnKaggleStatus.addEventListener('click', () => sendToMuse('Qual o status atual do meu notebook no Kaggle?', 'KAGGLE'));
  if (btnKagglePull) btnKagglePull.addEventListener('click', () => sendToMuse('Leia o código do meu notebook no Kaggle e me diga rapidamente o que ele faz.', 'KAGGLE'));
  if (btnKaggleOutput) btnKaggleOutput.addEventListener('click', () => sendToMuse('Verifique os outputs e resultados gerados pelo meu notebook no Kaggle.', 'KAGGLE'));
  if (btnKaggleRun) btnKaggleRun.addEventListener('click', () => sendToMuse('Rode agora o meu notebook no Kaggle.', 'KAGGLE'));

  btnClearSerial.addEventListener('click', () => {
    serialOutput.innerHTML = '';
  });

  // =========================================================================
  // Live Clock & Telemetry Polling
  // =========================================================================
  function updateClock() {
    const now = new Date();
    const hhmm = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (amoledClock) amoledClock.textContent = hhmm;
    if (sleepClock) sleepClock.textContent = hhmm;
  }
  updateClock();
  setInterval(updateClock, 1000);

  const pageStartMs = Date.now();
  async function pollTelemetry() {
    if (IS_STATIC_HOST) {
      const upSec = Math.floor((Date.now() - pageStartMs) / 1000);
      const h = String(Math.floor(upSec / 3600)).padStart(2, '0');
      const m = String(Math.floor((upSec % 3600) / 60)).padStart(2, '0');
      const sec = String(upSec % 60).padStart(2, '0');
      uptimeLabel.textContent = `up ${h}:${m}:${sec}`;
      return;
    }
    try {
      const res = await fetch('/api/state');
      const s = await res.json();
      if (wifiChip) wifiChip.textContent = `WiFi ${s.wifiRssi}dBm`;
      if (batChip) batChip.textContent = `${s.batteryPct}%`;
      psramVal.textContent = `${(s.psramUsedKB / 1024).toFixed(1)} / ${(s.psramTotalKB / 1024).toFixed(1)} MB`;
      heapVal.textContent = `${s.freeHeapKB} KB`;
      const h = String(Math.floor(s.uptimeSec / 3600)).padStart(2, '0');
      const m = String(Math.floor((s.uptimeSec % 3600) / 60)).padStart(2, '0');
      const sec = String(s.uptimeSec % 60).padStart(2, '0');
      uptimeLabel.textContent = `up ${h}:${m}:${sec}`;
      if (s.kaggleServerConfigured) {
        if (kaggleUser && !kaggleUser.value && s.kaggleDefaultUser) kaggleUser.value = s.kaggleDefaultUser;
        if (kaggleSlug && !kaggleSlug.value && s.kaggleDefaultSlug) kaggleSlug.value = s.kaggleDefaultSlug;
        if (kaggleStatus) {
          kaggleStatus.textContent = `Conectado (${s.kaggleDefaultSlug || s.kaggleDefaultUser})`;
          kaggleStatus.style.color = '#4ade80';
        }
      }
    } catch (_) {}
  }
  pollTelemetry();
  setInterval(pollTelemetry, 3000);

  // Init
  setLedColor('#38bdf8');
  setBrightness(85);
  bootSequence();

  // ===== Ao abrir o app, a escuta contínua já começa ligada =====
  // Modo padrão: Conversa Contínua (ouve tudo). Se ela trocar o modo, o app lembra.
  try {
    const modoSalvo = localStorage.getItem('claudinho_modo_escuta') || 'continuous';
    if (modoSalvo !== listenMode) {
      listenMode = modoSalvo;
      touchMode.textContent = listenMode === 'wake' ? 'WAKE' : '24H';
      const radio = document.querySelector(`input[name="listenMode"][value="${listenMode}"]`);
      if (radio) radio.checked = true;
    }
    document.querySelectorAll('input[name="listenMode"]').forEach((r) => r.addEventListener('change', (e) => { try { localStorage.setItem('claudinho_modo_escuta', e.target.value); } catch (_) {} }));
    if (typeof touchMode !== 'undefined' && touchMode) touchMode.addEventListener('click', () => setTimeout(() => { try { localStorage.setItem('claudinho_modo_escuta', listenMode); } catch (_) {} }, 50));
  } catch (_) {}

  let autoEscutaFeita = false;
  async function ligarEscutaAutomatica() {
    if (autoEscutaFeita || alwaysListening) return;
    autoEscutaFeita = true;
    try {
      await startAlwaysListening();
      if (!alwaysListening) autoEscutaFeita = false; // não deu (ex.: iPhone pede um toque antes)
    } catch (_) {
      autoEscutaFeita = false;
    }
  }
  // Tenta ligar sozinho assim que abre; no iPhone, se precisar de toque, liga no primeiro toque em qualquer lugar
  setTimeout(ligarEscutaAutomatica, 1200);
  const primeiroToque = (ev) => {
    if (alwaysListening) { document.removeEventListener('pointerup', primeiroToque, true); return; }
    // botões que já ligam/desligam a escuta sozinhos não precisam disso (evita ligar e desligar no mesmo toque)
    if (ev && ev.target && ev.target.closest && ev.target.closest('#btnStartAlwaysOn, #touchMic, #btnHwBoot, #orbTapZone')) return;
    ligarEscutaAutomatica();
  };
  document.addEventListener('pointerup', primeiroToque, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !alwaysListening) { autoEscutaFeita = false; setTimeout(ligarEscutaAutomatica, 600); }
  });
})();
