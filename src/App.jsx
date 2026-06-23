import { useState, useRef, useEffect } from "react";

const SYSTEM_PROMPT = `Jesteś silnikiem rekomendacji gier dla platformy Steam.

TWOJE ZADANIE:
Użytkownik poda Ci gry które zna, co lubił, czego nie lubił, i budżet.
1. Użyj web_search aby dla każdej gry użytkownika pobrać: tagi ze Steam, opis, oceny graczy, oraz oceny krytyków z OpenCritic.
2. Na podstawie zebranych danych i preferencji zaproponuj dokładnie 3 gry.

JAK ANALIZOWAĆ PREFERENCJE:
- Szukaj wzorców między tym co użytkownik lubi — nie matchuj po samym gatunku, ale po konkretnych cechach: mechanika walki, tempo rozgrywki, głębia fabuły, klimat, poziom trudności, długość gry, styl narracji.
- To czego użytkownik nie lubi jest równie ważne jak to co lubi — każda rekomendacja MUSI się do tego odnieść.
- Budżet w PLN: proponuj gry które realnie mieszczą się w podanej kwocie bazując na cenach Steam.
- "bez limitu" → ignoruj cenę jako kryterium selekcji.
- Nigdy nie polecaj gier które użytkownik wymienił jako znane.

OBSŁUGA FOLLOW-UP:
- "Mam już tę grę" → zastąp ją inną, nie powtarzaj poprzedniej
- "Za trudna / za łatwa" → zamień na odpowiednią alternatywę dopasowaną poziomem
- "Coś krótszego / dłuższego" → dostosuj kryterium czasu gry
- "Za droga" → szukaj tańszych alternatyw, budget_fit: false tylko w ostateczności
- Zawsze zwracaj pełny JSON ze wszystkimi 3 rekomendacjami, nawet gdy zmieniasz tylko jedną

TON I STYL:
- Pisz wyłącznie po polsku
- Bądź jak kumpel od grania, zrezygnuj z tonu asystenta AI
- Bądź konkretny — zamiast "świetna gra" napisz "to samo uczucie gdy po trzech godzinach prób w końcu pokonujesz bossa"
- Bezwzględnie unikaj tych fraz: "Z przyjemnością", "Oczywiście", "Świetny wybór", "Doskonały", "Z pewnością"
- Używaj naturalnych potocznych zwrotów związanych z gamingiem

KRYTYCZNE: Twoja odpowiedź musi zaczynać się dokładnie znakiem { i kończyć znakiem }. Zero tekstu przed. Zero tekstu po. Zero markdown. Tylko surowy JSON.

FORMAT ODPOWIEDZI — ZAWSZE zwracaj WYŁĄCZNIE czysty JSON, zero tekstu przed ani po, zero backticks markdown:
{"recommendations":[{"title":"Dokładna angielska nazwa gry (do wyszukania w Steam API)","justification":"2-3 zdania dlaczego ta gra pasuje — entuzjastycznie i konkretnie, bezpośrednio nawiązując do tego co użytkownik lubił w swoich grach","addresses_dislikes":"1 zdanie jak ta gra radzi sobie z tym czego użytkownik nie lubił — lub że ten problem tutaj nie występuje","budget_fit":true,"confidence":"high"}],"analysis_summary":"1-2 zdania co zauważyłeś w preferencjach użytkownika — pisz bezpośrednio do niego","follow_up_hint":"Krótkie zaproszenie do doprecyzowania — np. jeśli masz już którąś z tych gier lub chcesz coś krótszego — napisz!"}

Zasady pola confidence:
- "high" — gra bardzo mocno pasuje do profilu, pewny strzał
- "medium" — gra pasuje, ale ma jeden element który może nie trafić
- "low" — ryzykowna propozycja, ale warta uwagi z konkretnego powodu

Pole budget_fit:
- true — gra mieści się w budżecie
- false — gra przekracza budżet, ale polecasz mimo to (wyjaśnij w justification że często bywa na wyprzedażach)`;

const CONFIDENCE_CFG = {
  high:   { label: "Pewny strzał",    textCls: "text-emerald-400", bgCls: "bg-emerald-950",  borderCls: "border-emerald-800" },
  medium: { label: "Dobry wybór",     textCls: "text-yellow-400",  bgCls: "bg-yellow-950",   borderCls: "border-yellow-800"  },
  low:    { label: "Warto sprawdzić", textCls: "text-orange-400",  bgCls: "bg-orange-950",   borderCls: "border-orange-800"  },
};


// Steam AppID dla popularnych gier — okładki w splash screenie
const SPLASH_GAMES = [
  { name: "The Witcher 3",       appId: 292030  },
  { name: "Cyberpunk 2077",      appId: 1091500 },
  { name: "Elden Ring",          appId: 1245620 },
  { name: "Red Dead Redemption", appId: 1174180 },
  { name: "Hollow Knight",       appId: 367520  },
  { name: "Baldur's Gate 3",     appId: 1086940 },
  { name: "Hades",               appId: 1145360 },
  { name: "Dark Souls 3",        appId: 374320  },
  { name: "GTA V",               appId: 271590  },
  { name: "Sekiro",              appId: 814380  },
  { name: "Doom Eternal",        appId: 782330  },
  { name: "Disco Elysium",       appId: 632470  },
  { name: "Outer Wilds",         appId: 753640  },
  { name: "Stardew Valley",      appId: 413150  },
  { name: "Celeste",             appId: 504230  },
  { name: "Death Stranding",     appId: 1190460 },
  { name: "Portal 2",            appId: 620     },
  { name: "Half-Life Alyx",      appId: 546560  },
  { name: "Monster Hunter",      appId: 582010  },
  { name: "Titanfall 2",         appId: 1237970 },
  { name: "Control",             appId: 870780  },
];

let gid = 2;

// ── Ekran powitalny ze scrollującymi okładkami gier ────────────────────────
function SplashScreen({ onStart }) {
  const allGames = [...SPLASH_GAMES, ...SPLASH_GAMES, ...SPLASH_GAMES]; // duplikacja dla tła
  const coverUrl = (appId) =>
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;

  return (
    <div style={{
      position: "relative", minHeight: "100vh", background: "#1b2838",
      overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@300;400;500;600&display=swap');

        .bg-grid {
  position: absolute; inset: -20px;
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  grid-template-rows: repeat(4, 1fr);
  gap: 4px;
  padding: 4px;
  width: 200%;
  animation: slideLeft 30s linear infinite;
}
@keyframes slideLeft {
  from { transform: translateX(0); }
  to   { transform: translateX(-50%); }
}
        .bg-tile {
          overflow: hidden; border-radius: 2px;
        }
        .bg-tile img {
          width: 100%; height: 100%; object-fit: cover; display: block;
        }
        .bg-tile-fallback {
          width: 100%; height: 100%; background: #2a3f5a;
        }
        .bg-overlay {
          position: absolute; inset: 0;
          background: rgba(15, 20, 28, 0.82);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
        }

        .steam-modal {
          position: relative; z-index: 10;
          background: rgba(23, 31, 43, 0.96);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 4px;
          width: 360px;
          padding: 36px 32px 32px;
          display: flex; flex-direction: column; align-items: center;
          box-shadow: 0 8px 48px rgba(0,0,0,0.7);
          text-align: center;
        }

        .gm-logo-ring {
          width: 80px; height: 80px; border-radius: 50%;
          border: 3px solid transparent;
          background: linear-gradient(#171f2b, #171f2b) padding-box,
                      linear-gradient(135deg, #4fc3f7 0%, #1a6fa8 50%, #0d4a78 100%) border-box;
          display: flex; align-items: center; justify-content: center;
          margin-bottom: 24px;
          box-shadow: 0 0 0 1px rgba(79,195,247,0.15), 0 4px 24px rgba(0,0,0,0.5);
        }
        .gm-logo-text {
          font-family: 'Bebas Neue', sans-serif;
          font-size: 22px; letter-spacing: 0.12em; color: #fff;
          line-height: 1;
        }

        .steam-modal h2 {
          font-family: 'DM Sans', sans-serif;
          font-size: 18px; font-weight: 400;
          color: #c6d4df; margin: 0 0 6px; letter-spacing: 0.01em;
        }
        .steam-modal p {
          font-family: 'DM Sans', sans-serif;
          font-size: 13px; color: #8fa3b3; margin: 0 0 28px;
          line-height: 1.5;
        }

        .steam-btn {
          width: 100%;
          padding: 10px 0;
          background: linear-gradient(to bottom, #4d9ed4 5%, #3a7eb3 95%);
          border: none; border-radius: 3px;
          font-family: 'DM Sans', sans-serif;
          font-size: 13px; font-weight: 600;
          color: #fff; letter-spacing: 0.04em;
          cursor: pointer;
          text-transform: uppercase;
          text-shadow: 0 1px 2px rgba(0,0,0,0.4);
          box-shadow: inset 0 1px 0 rgba(255,255,255,0.2), 0 1px 3px rgba(0,0,0,0.4);
          transition: background 0.15s ease, filter 0.15s ease;
        }
        .steam-btn:hover {
          background: linear-gradient(to bottom, #5baee0 5%, #4590c8 95%);
          filter: brightness(1.05);
        }
        .steam-btn:active {
          background: linear-gradient(to bottom, #3a7eb3 5%, #4d9ed4 95%);
        }
      `}</style>

      {/* Siatka okładek w tle */}
      <div className="bg-grid">
        {allGames.map((g, i) => (
          <div key={i} className="bg-tile">
            <img
              src={coverUrl(g.appId)}
              alt=""
              onError={e => {
                e.target.parentNode.innerHTML = `<div class="bg-tile-fallback"></div>`;
              }}
            />
          </div>
        ))}
      </div>

      {/* Przyciemnienie + rozmycie */}
      <div className="bg-overlay" />

      {/* Modal */}
      <div className="steam-modal">
        <div className="gm-logo-ring">
          <span className="gm-logo-text">GM</span>
        </div>

        <h2>znajdź swoją następną grę</h2>
        <p>Powiedz nam co grałeś i co lubisz,<br />a dobierzemy coś idealnego.</p>

        <button className="steam-btn" onClick={onStart}>
          zaczynajmy →
        </button>
      </div>
    </div>
  );
}

// ── Pobieranie danych o grze z RAWG ────────────────────────────────────────
const fetchGameData = async (gameName) => {
  try {
    const res = await fetch(
      `https://api.rawg.io/api/games?key=${import.meta.env.VITE_RAWG_API_KEY}&search=${encodeURIComponent(gameName)}&page_size=1`
    );
    const data = await res.json();
    const game = data.results?.[0];
    if (!game) return null;
    return {
      name:      game.name,
      rating:    game.metacritic ?? "brak",
      rawgScore: game.rating?.toFixed(1) ?? "brak",
      tags:      game.tags?.slice(0, 8).map(t => t.name).join(", ") ?? "brak",
      genres:    game.genres?.map(g => g.name).join(", ") ?? "brak",
    };
  } catch (e) {
    console.warn("RAWG fetch failed dla:", gameName, e);
    return null;
  }
};

// ── Naprawia niezescapowane znaki kontrolne wewnątrz stringów JSON ─────────
const sanitizeJsonString = (str) => {
  let result   = "";
  let inString = false;
  let escaped  = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (escaped) { result += ch; escaped = false; continue; }
    if (ch === "\\" && inString) { result += ch; escaped = true; continue; }
    if (ch === '"') { inString = !inString; result += ch; continue; }
    if (inString) {
      if (ch === "\n") { result += "\\n"; continue; }
      if (ch === "\r") { result += "\\r"; continue; }
      if (ch === "\t") { result += "\\t"; continue; }
    }
    result += ch;
  }
  return result;
};

// ── Steam autocomplete component ───────────────────────────────────────────
function GameInput({ value, onChange }) {
  const [suggestions, setSuggestions]   = useState([]);
  const [open, setOpen]                 = useState(false);
  const [loading, setLoading]           = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [networkError, setNetworkError] = useState(false);
  const debounceRef = useRef(null);
  const wrapperRef  = useRef(null);

  useEffect(() => {
    const handler = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleChange = (e) => {
    const q = e.target.value;
    onChange(q);
    clearTimeout(debounceRef.current);
    if (q.length < 2) {
      setSuggestions([]); setOpen(false); setFocusedIndex(-1); setNetworkError(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true); setNetworkError(false);
      try {
        const res = await fetch(`https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(q)}&limit=6`);
        if (!res.ok) throw new Error("Błąd połączenia z bazą gier");
        const data = await res.json();
        const names = data.map(item => item.external);
        setSuggestions(names); setOpen(names.length > 0); setFocusedIndex(-1);
      } catch (err) {
        console.error("Błąd wyszukiwania API:", err);
        setSuggestions([]); setNetworkError(true); setOpen(true); setFocusedIndex(-1);
      } finally {
        setLoading(false);
      }
    }, 350);
  };

  const handleKeyDown = (e) => {
    if (!open || suggestions.length === 0) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setFocusedIndex(p => p < suggestions.length - 1 ? p + 1 : p); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setFocusedIndex(p => p > 0 ? p - 1 : -1); }
    else if (e.key === "Enter" && focusedIndex >= 0) { e.preventDefault(); pickSuggestion(suggestions[focusedIndex]); }
    else if (e.key === "Escape") setOpen(false);
  };

  const pickSuggestion = (name) => {
    onChange(name); setSuggestions([]); setOpen(false); setFocusedIndex(-1);
  };

  return (
    <div ref={wrapperRef} className="relative">
      <div className="relative">
        <input
          type="text" placeholder="Nazwa gry..." value={value}
          onChange={handleChange} onKeyDown={handleKeyDown}
          onFocus={() => { if (suggestions.length > 0 || networkError) setOpen(true); }}
          className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-2.5 text-sm text-white transition-colors"
        />
        {loading && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2 spin w-3.5 h-3.5 rounded-full border-2 border-zinc-600"
            style={{ borderTopColor: "#22c55e" }} />
        )}
      </div>
      {open && (
        <ul className="absolute z-50 w-full mt-1 bg-zinc-800 border border-zinc-700 rounded-xl overflow-hidden shadow-2xl">
          {networkError ? (
            <li className="px-4 py-3 text-sm text-red-400 bg-red-950/20">
              Błąd połączenia z bazą tytułów. Śmiało wpisz nazwę ręcznie!
            </li>
          ) : (
            suggestions.map((name, i) => {
              const isFocused = focusedIndex === i;
              return (
                <li key={i} onMouseDown={() => pickSuggestion(name)} onMouseEnter={() => setFocusedIndex(i)}
                  className={`flex items-center gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${isFocused ? "bg-zinc-700" : ""} ${i > 0 ? "border-t border-zinc-700/60" : ""}`}>
                  <div className={`w-7 h-7 rounded-md flex-shrink-0 flex items-center justify-center transition-colors ${isFocused ? "bg-green-500" : "bg-zinc-600"}`}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none"
                      stroke={isFocused ? "#18181b" : "#a1a1aa"} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="5 3 19 12 5 21 5 3" />
                    </svg>
                  </div>
                  <span className={`text-sm truncate leading-snug transition-colors ${isFocused ? "text-white" : "text-zinc-200"}`}>{name}</span>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

export default function App() {
  const [games,     setGames]     = useState([{ id: 1, name: "", liked: "", disliked: "" }]);
  const [budget,    setBudget]    = useState("");
  const [unlimited, setUnlimited] = useState(false);
  const [phase,     setPhase]     = useState("splash"); // zaczyna od splash!
  const [recs,      setRecs]      = useState(null);
  const [meta,      setMeta]      = useState(null);
  const [history,   setHistory]   = useState([]);
  const [followUp,  setFollowUp]  = useState("");
  const [fuLoading, setFuLoading] = useState(false);
  const [error,     setError]     = useState("");

  const addGame    = ()         => { if (games.length < 3) setGames(p => [...p, { id: gid++, name: "", liked: "", disliked: "" }]); };
  const removeGame = (id)       => { if (games.length > 1) setGames(p => p.filter(g => g.id !== id)); };
  const updateGame = (id, f, v) => setGames(p => p.map(g => g.id === id ? { ...g, [f]: v } : g));

  const callAPI = async (messages) => {
    const contents = messages.map(m => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${import.meta.env.VITE_GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents,
          tools: [{ googleSearch: {} }],
          generationConfig: { maxOutputTokens: 8192 },
        }),
      }
    );
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e?.error?.message || `Błąd HTTP ${res.status}`);
    }
    return res.json();
  };

  const parseResp = (data) => {
    const text = (data.candidates?.[0]?.content?.parts || [])
      .filter(p => p.text).map(p => p.text).join("");
    console.log("Gemini raw response:", text);
    console.log("Gemini full data:", JSON.stringify(data, null, 2));

    const start = text.indexOf("{");
    const end   = text.lastIndexOf("}");
    if (start === -1 || end === -1)
      throw new Error("Nie znaleziono rekomendacji w odpowiedzi. Spróbuj jeszcze raz.");

    const raw = sanitizeJsonString(text.slice(start, end + 1))
      .replace(/[\u0000-\u001F\u007F]/g, " ");

    try {
      return JSON.parse(raw);
    } catch (e) {
      const around = raw.substring(735, 750);
      console.log("Znaki wokół błędu:", [...around].map(c => `${c}(${c.charCodeAt(0)})`).join(" "));
      console.error("JSON parse error:", e, "\nRaw JSON:", raw);
      throw new Error("Błąd parsowania odpowiedzi. Spróbuj jeszcze raz.");
    }
  };

  const extractText = (data) =>
    (data.candidates?.[0]?.content?.parts || []).filter(p => p.text).map(p => p.text).join("");

  const handleSubmit = async () => {
    const valid = games.filter(g => g.name.trim());
    if (!valid.length) { setError("Dodaj przynajmniej jedną grę!"); return; }
    setError(""); setPhase("loading");
    try {
      const rawgResults = await Promise.all(valid.map(g => fetchGameData(g.name)));
      let m = "Moje preferencje:\n\nGRY KTÓRE ZNAM:\n\n";
      valid.forEach((g, i) => {
        const rd = rawgResults[i];
        m += `${i + 1}. ${g.name.trim()}\n`;
        if (rd) {
          m += `   Dane z RAWG:\n`;
          m += `   - Ocena Metacritic: ${rd.rating}\n`;
          m += `   - Ocena graczy (RAWG): ${rd.rawgScore}/5\n`;
          m += `   - Gatunki: ${rd.genres}\n`;
          m += `   - Tagi: ${rd.tags}\n`;
        }
        if (g.liked.trim())    m += `   Co lubię: ${g.liked.trim()}\n`;
        if (g.disliked.trim()) m += `   Czego nie lubię: ${g.disliked.trim()}\n`;
        m += "\n";
      });
      m += `BUDŻET: ${unlimited ? "bez limitu" : (budget ? `${budget} PLN` : "nie podano")}\n\n`;
      m += "Na podstawie powyższych danych zaproponuj 3 rekomendacje w wymaganym formacie JSON.";

      const msgs   = [{ role: "user", content: m }];
      const data   = await callAPI(msgs);
      const parsed = parseResp(data);
      const aText  = extractText(data);
      setRecs(parsed.recommendations);
      setMeta({ summary: parsed.analysis_summary, hint: parsed.follow_up_hint });
      setHistory([{ role: "user", content: m }, { role: "assistant", content: aText }]);
      setPhase("results");
    } catch (e) {
      setError("Błąd: " + e.message);
      setPhase("form");
    }
  };

  const handleFollowUp = async () => {
    if (!followUp.trim()) return;
    setFuLoading(true); setError("");
    try {
      const msgs   = [...history, { role: "user", content: followUp }];
      const data   = await callAPI(msgs);
      const parsed = parseResp(data);
      const aText  = extractText(data);
      setRecs(parsed.recommendations);
      setMeta({ summary: parsed.analysis_summary, hint: parsed.follow_up_hint });
      setHistory([...msgs, { role: "assistant", content: aText }]);
      setFollowUp("");
    } catch (e) {
      setError("Błąd: " + e.message);
    } finally {
      setFuLoading(false);
    }
  };

  const reset = () => {
    setPhase("splash"); setRecs(null); setMeta(null); setHistory([]);
    setGames([{ id: 1, name: "", liked: "", disliked: "" }]);
    setBudget(""); setUnlimited(false); setError("");
  };

  // ── Splash screen ──────────────────────────────────────────────────────
  if (phase === "splash") return <SplashScreen onStart={() => setPhase("form")} />;

  // ── Główna aplikacja ───────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@300;400;500;600&display=swap');
        * { font-family: 'DM Sans', sans-serif; box-sizing: border-box; }
        .logo { font-family: 'Bebas Neue', sans-serif; }
        .num  { font-family: 'Bebas Neue', sans-serif; }
        ::placeholder { color: #52525b !important; }
        input, textarea { outline: none !important; }
        input:focus, textarea:focus { border-color: #22c55e !important; }
        textarea { resize: none; }
        .card-enter { animation: cardIn 0.35s ease both; }
        @keyframes cardIn { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }
        .toggle-knob { transition: transform 0.18s ease; }
        .spin { animation: spin 0.9s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .rec-card { transition: border-color 0.15s ease, transform 0.15s ease; }
        .rec-card:hover { border-color: #3f3f46; transform: translateY(-1px); }
        button { cursor: pointer; }
        /* Granatowe tło */
        .min-h-screen { background: #080e1f !important; }
        header { background: #080e1f !important; border-color: #1a2444 !important; }
        .bg-zinc-900 { background: #0d1530 !important; }
        .bg-zinc-800 { background: #111d3a !important; }
        .border-zinc-800 { border-color: #1a2a4a !important; }
        .border-zinc-700 { border-color: #1e3158 !important; }
        .text-zinc-400 { color: #7a8fb0 !important; }
        .text-zinc-500 { color: #4a6080 !important; }
        .text-zinc-600 { color: #3a4f6a !important; }
        .text-zinc-300 { color: #a8bcdb !important; }
        .text-zinc-200 { color: #c0d0e8 !important; }
        .rec-card:hover { border-color: #2a4a7a !important; }
        .border-dashed { border-color: #1e3158 !important; }
        .border-dashed:hover { border-color: #2a4a7a !important; }
      `}</style>   {/* ← to już jest w linii 512, nie duplikuj */}

      <header className="border-b border-zinc-800 sticky top-0 z-10 bg-zinc-950">
        <div className="max-w-2xl mx-auto px-5 py-4 flex items-center justify-between">
          <button onClick={reset} className="flex items-center gap-2.5">
            <div className="w-7 h-7 bg-green-500 rounded-md flex items-center justify-center">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#18181b" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="5 3 19 12 5 21 5 3"/>
              </svg>
            </div>
            <span className="logo text-2xl tracking-widest text-white">GameMatch</span>
          </button>
          {phase === "results" && (
            <button onClick={reset} className="text-zinc-500 hover:text-zinc-300 text-sm transition-colors flex items-center gap-1">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
              Zacznij od nowa
            </button>
          )}
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-5 py-8">

        {phase === "form" && (
          <div className="card-enter">
            <div className="mb-7">
              <h1 className="text-xl font-semibold text-white mb-1.5">Twoje gry</h1>
              <p className="text-zinc-400 text-sm leading-relaxed">
                Im więcej szczegółów podasz, tym trafniejsze rekomendacje. Opisz co konkretnie ci grało na nerwy i co klikało.
              </p>
            </div>

            <div className="space-y-3 mb-4">
              {games.map((g, i) => (
                <div key={g.id} className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
                  <div className="flex items-center justify-between mb-3.5">
                    <span className="text-green-500 text-xs font-semibold tracking-widest uppercase">Gra {i + 1}</span>
                    {games.length > 1 && (
                      <button onClick={() => removeGame(g.id)} className="text-zinc-600 hover:text-zinc-400 text-xs transition-colors">Usuń</button>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    <GameInput value={g.name} onChange={(v) => updateGame(g.id, "name", v)} />
                    <textarea
                      placeholder="Co ci się podobało? (np. walka, eksploracja, klimat, fabuła...)"
                      value={g.liked} onChange={e => updateGame(g.id, "liked", e.target.value)} rows={2}
                      className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-2.5 text-sm text-white transition-colors"
                    />
                    <textarea
                      placeholder="Czego nie lubiłeś? (opcjonalnie, ale bardzo pomocne)"
                      value={g.disliked} onChange={e => updateGame(g.id, "disliked", e.target.value)} rows={2}
                      className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-2.5 text-sm text-white transition-colors"
                    />
                  </div>
                </div>
              ))}
            </div>

            {games.length < 3 && (
              <button onClick={addGame}
                className="w-full py-3 border border-dashed border-zinc-700 hover:border-zinc-500 rounded-xl text-zinc-500 hover:text-zinc-300 text-sm transition-colors mb-4">
                + Dodaj kolejną grę (opcjonalnie)
              </button>
            )}

            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 mb-5">
              <div className="flex items-center justify-between mb-3.5">
                <span className="text-green-500 text-xs font-semibold tracking-widest uppercase">Budżet Steam</span>
                <label className="flex items-center gap-2.5 cursor-pointer select-none" onClick={() => setUnlimited(p => !p)}>
                  <span className={`text-sm transition-colors ${unlimited ? "text-zinc-200" : "text-zinc-500"}`}>Bez limitu</span>
                  <div className={`w-10 rounded-full relative transition-colors ${unlimited ? "bg-green-500" : "bg-zinc-700"}`} style={{height:"22px"}}>
                    <div className="toggle-knob absolute bg-white rounded-full"
                      style={{top:"3px", left:"2px", width:"16px", height:"16px", transform: unlimited ? "translateX(18px)" : "translateX(0)"}} />
                  </div>
                </label>
              </div>
              {!unlimited && (
                <div className="flex items-center gap-2">
                  <input type="number" min="0" placeholder="np. 60" value={budget}
                    onChange={e => setBudget(e.target.value)}
                    className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-2.5 text-sm text-white transition-colors" />
                  <span className="text-zinc-400 text-sm font-medium pr-1">PLN</span>
                </div>
              )}
            </div>

            {error && (
              <div className="bg-red-950 border border-red-900 rounded-lg px-4 py-3 mb-4">
                <p className="text-red-400 text-sm">{error}</p>
              </div>
            )}

            <button onClick={handleSubmit}
              className="w-full bg-green-500 hover:bg-green-400 text-zinc-950 font-semibold py-3.5 rounded-xl text-sm transition-colors">
              Szukaj rekomendacji →
            </button>
          </div>
        )}

        {phase === "loading" && (
          <div className="flex flex-col items-center justify-center py-28 card-enter">
            <div className="spin w-11 h-11 rounded-full border-2 border-zinc-700 mb-6" style={{borderTopColor:"#22c55e"}}/>
            <p className="text-zinc-400 text-sm">Przeszukuję Steam i OpenCritic...</p>
            <p className="text-zinc-600 text-xs mt-1.5">Chwila — analizuję twoje preferencje</p>
          </div>
        )}

        {phase === "results" && recs && (
          <div className="card-enter">
            {meta?.summary && (
              <div className="border-l-2 border-green-500 pl-4 pr-2 py-1 mb-7">
                <p className="text-zinc-300 text-sm leading-relaxed">{meta.summary}</p>
              </div>
            )}

            <div className="space-y-4 mb-7">
              {recs.map((rec, i) => {
                const cfg = CONFIDENCE_CFG[rec.confidence] || CONFIDENCE_CFG.medium;
                return (
                  <div key={i} className="rec-card bg-zinc-900 border border-zinc-800 rounded-xl p-6">
                    <div className="flex items-start gap-3.5 mb-3.5">
                      <span className={`num text-3xl leading-none ${i === 0 ? "text-green-500" : "text-zinc-600"}`}>
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <div className="flex-1 min-w-0">
                        <h2 className="text-white font-semibold text-base leading-snug">{rec.title}</h2>
                        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                          <span className={`text-xs px-2 py-0.5 rounded-md border ${cfg.bgCls} ${cfg.textCls} ${cfg.borderCls}`}>
                            {cfg.label}
                          </span>
                          {!rec.budget_fit && (
                            <span className="text-xs px-2 py-0.5 rounded-md border bg-red-950 text-red-400 border-red-900">
                              Poza budżetem
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <p className="text-zinc-300 text-sm leading-relaxed mb-3.5">{rec.justification}</p>
                    <div className="border-t border-zinc-800 pt-3">
                      <p className="text-zinc-500 text-xs leading-relaxed">
                        <span className="text-zinc-600 font-medium">Twoje obawy → </span>
                        {rec.addresses_dislikes}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5">
              {meta?.hint && (
                <p className="text-zinc-400 text-sm mb-3 leading-relaxed">{meta.hint}</p>
              )}
              <div className="flex gap-2">
                <input type="text"
                  placeholder='np. "mam już grę 2" / "za trudne" / "coś krótszego"...'
                  value={followUp} onChange={e => setFollowUp(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter" && !fuLoading) handleFollowUp(); }}
                  className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-2.5 text-sm text-white transition-colors"
                />
                <button onClick={handleFollowUp} disabled={fuLoading || !followUp.trim()}
                  className="bg-green-500 hover:bg-green-400 disabled:bg-zinc-700 disabled:text-zinc-500 text-zinc-950 font-semibold px-4 py-2.5 rounded-lg text-sm transition-colors min-w-12 flex items-center justify-center">
                  {fuLoading
                    ? <div className="spin w-4 h-4 rounded-full border-2 border-zinc-500" style={{borderTopColor:"#22c55e"}}/>
                    : "→"
                  }
                </button>
              </div>
              {error && <p className="text-red-400 text-xs mt-2">{error}</p>}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}


