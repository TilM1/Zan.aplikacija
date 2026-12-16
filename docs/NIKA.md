# AI klicateljica (Nika) in urnik zastopnikov

Nika je glasovna AI klicateljica (ElevenLabs). Med klicem prek dveh API-jev v CRM-ju preveri proste termine in termin rezervira. Termin se v CRM-ju pokaže kot vsak drug: v Koledarju, pri stranki in v statistiki klicateljev (klicatelj = profil »Nika«).

## Pravila za termine

- Začetki samo na mreži **9:00, 11:00, 13:00, 15:00, 17:00, 19:00** (po slovenskem času).
- Termin je najprej **jutri**, nikoli danes. Ponudi se največ 21 dni vnaprej (privzeto 7).
- Med dvema terminoma istega zastopnika sta vsaj **2 uri** (upošteva vse odprte termine, tudi tiste, ki jih vnese človek).
- Termin, ki ga rezervira Nika, v koledarju zasede **60 minut**. Stranki Nika reče »petnajst minut«.
- Ure posameznega zastopnika vzame iz **urnika** (`/urnik` v Telegramu). Delavnik, ki ni vpisan, šteje kot 9–19. Vikend se ponudi samo, če ga zastopnik vpiše.
- Zastopniki so vsi aktivni profili z vlogo Zastopnik ali Lastnik. Če sta ob isti uri prosta oba, dobi termin tisti, ki ga je Nika omenila (`zastopnik`), sicer tisti z manj termini v tistem tednu.

## API

Oba klica zahtevata glavo `Authorization: Bearer <NIKA_API_KEY>`. Brez okoljskih spremenljivk vrneta 404.

`GET /api/nika/slots?dni=7`

```json
{ "dnevi": [ { "datum": "2026-12-18", "dan": "petek, 18.12.2026",
  "termini": [ { "start": "2026-12-18T16:00:00.000Z", "ura": "17", "izgovori": "ob petih popoldne", "zastopniki": ["Žan", "Maks"] } ] } ],
  "ni_terminov": false }
```

`POST /api/nika/book`

```json
{ "start": "2026-12-18T16:00:00.000Z", "ime": "Janez", "priimek": "Novak", "telefon": "041 123 456",
  "naslov": "Dunajska cesta 176", "kraj": "Ljubljana", "posta": "", "zastopnik": "Žan", "opomba": "" }
```

Odgovor je vedno 200: `{ "ok": true, "zastopnik": "Žan", "datum": "18.12.2026", "ura": "17:00", … }` ali `{ "ok": false, "error": "Ta ura ni več prosta.", "prosti_termini_isti_dan": ["ob sedmih zvečer"] }`.

Stranko poišče po telefonu. Če obstaja, ji doda nov termin; če ima že odprt termin, vrne napako. Sicer ustvari novo stranko.

## Namestitev

1. **Baza:** v Supabase SQL Editor zaženi `supabase/migrations/20261216120000_agent_schedule.sql` (ali `npm run db:migrate`).
2. **Profil Nika:** Zaposleni → Nov zaposleni → vloga Klicatelj, ime »Nika (AI)«. Kopiraj ID profila (iz URL-ja profila).
3. **Vercel → Environment Variables:** `NIKA_API_KEY` (`openssl rand -hex 32`) in `NIKA_CALLER_ID` (ID iz koraka 2). Redeploy.
4. **ElevenLabs:** orodji `preveri_termine` in `rezerviraj_termin` kažeta na `https://<domena>/api/nika/slots` in `/api/nika/book`, ključ je v skrivnosti ElevenLabs.
5. **Telegram za zastopnike:** v `TELEGRAM_ALLOWED_USERS` dodaj `<telegram id>:<e-pošta zastopnika>` (ID izve, ko botu napiše karkoli). Zastopniki vidijo samo `/urnik`.

## Urnik prek Telegrama

`/urnik` → bot pošlje predlogo za naslednji teden (predizpolnjeno s shranjenim). Zastopnik za vsak dan vpiše ure, npr. `9-13, 15-19`, ali `prost`, in pošlje nazaj. Ure pomenijo, kdaj lahko termin **začne**. Po potrditvi (✅) se shrani v tabelo `agent_schedule`. Do konca tedna ga lahko kadarkoli popravi. V petek zjutraj bot opomni tiste, ki za naslednji teden še niso vpisali ničesar.

## Urnik iz drugega bota (Klicna centrala)

Bot Klicne centrale lahko urnik vpisuje prek API-ja, z istim ključem `NIKA_API_KEY`. Zastopnika prepozna po e-pošti za prijavo v CRM.

- `GET /api/nika/schedule?email=maks@…` → `{ ok, zastopnik, teden_od, predloga, povzetek[] }`. `predloga` je besedilo, ki ga bot pošlje zastopniku.
- `POST /api/nika/schedule` `{ "email": "…", "besedilo": "#urnik 21.12.2026\nPon 21.12.: 9-13, 15-19\n…", "shrani": false }` → povzetek ali `napake[]`. Ko zastopnik potrdi, isti klic pošlji s `"shrani": true`.
