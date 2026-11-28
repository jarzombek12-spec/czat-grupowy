# 💬 Czat grupowy z obrazami

Prosty czat grupowy w czasie rzeczywistym zbudowany na **Node.js (Express + Socket.IO)**. Bez zewnętrznej bazy danych: wiadomości trafiają do pliku JSON, a obrazy na dysk (katalog `uploads/`). Użytkownicy mogą wysyłać obrazy i **edytować je w przeglądarce** (przycinanie, obracanie, pędzel, tekst, filtry) przed wysłaniem lub po wysłaniu.

## Funkcje

- Wybór pseudonimu (2–20 znaków), zapamiętywany w przeglądarce.
- Wiele pokoi: lista pokoi, tworzenie nowych, lista osób online w pokoju, wskaźnik „ktoś pisze…”.
- Wiadomości w czasie rzeczywistym (Socket.IO) z historią pokoju (ostatnie 200 wiadomości).
- Wysyłanie obrazów: przycisk 📎, przeciągnij i upuść, wklejanie ze schowka. Formaty PNG, JPEG, GIF, WebP, limit **5 MB** (walidacja po stronie klienta i serwera, serwer sprawdza też zawartość pliku).
- Edytor obrazów oparty na `<canvas>` (bez zewnętrznych bibliotek):
  - ✂️ przycinanie zaznaczonego obszaru,
  - ⟳ obrót o 90° w lewo/prawo i odbicie poziome,
  - 🖌️ pędzel z wyborem koloru i grubości oraz gumka,
  - 🔤 dodawanie tekstu (kolor, rozmiar),
  - 🎨 filtry: skala szarości, sepia, negatyw, jasność i kontrast,
  - cofanie zmian i przywracanie oryginału.
- Edycja **przed wysłaniem** (podgląd załącznika → „Edytuj”) oraz **po wysłaniu** (przycisk „Edytuj obraz” przy każdym obrazie): wynik można wysłać jako nową wiadomość albo, we własnej wiadomości, zastąpić nim oryginał.
- Edycja i usuwanie **własnych** wiadomości (autorstwo jest weryfikowane na serwerze, a nie tylko po pseudonimie). Usunięcie lub podmiana obrazu usuwa nieużywany plik z dysku.
- Responsywny, ciemny interfejs po polsku (działa na telefonie).

## Wymagania

- Node.js **22.x** (pole `engines` w `package.json`).

## Uruchomienie

```bash
npm install
npm start
```

Aplikacja działa pod adresem <http://localhost:3000>. Otwórz ją w kilku kartach z różnymi pseudonimami, aby przetestować czat.

### Zmienne środowiskowe

| Zmienna       | Domyślnie   | Opis                                   |
|---------------|-------------|----------------------------------------|
| `PORT`        | `3000`      | port HTTP                              |
| `DATA_DIR`    | `./data`    | katalog z bazą (`db.json`)             |
| `UPLOADS_DIR` | `./uploads` | katalog z wgranymi obrazami            |

## Testy

```bash
npm test                      # testy automatyczne (supertest + socket.io-client)
npm start &                   # w drugim terminalu: serwer
node scripts/smoke.js         # test dymny działającego serwera (upload + wiadomości)
```

Testy obejmują: upload (poprawny plik, zły typ, fałszywy obraz, limit rozmiaru), wiadomości w czasie rzeczywistym i izolację pokoi, edycję/usuwanie tylko własnych wiadomości, podmianę obrazu oraz tworzenie pokoi.

## Struktura

```
src/server.js     serwer Express + Socket.IO, upload obrazów
src/store.js      magazyn danych w pliku JSON
public/           frontend (index.html, app.js, editor.js, style.css)
test/             testy automatyczne
scripts/smoke.js  test dymny działającego serwera
```

## Wdrożenie na Render (hosting stały)

Najprostszy sposób na publiczny, stały adres HTTPS. W repozytorium jest Blueprint (`render.yaml`) na darmowy serwis webowy.

Jednym kliknięciem: [wdroż na Render](https://render.com/deploy?repo=https://github.com/jarzombek12-spec/czat-grupowy)

Albo ręcznie:

1. Otwórz powyższy link (albo na [Render](https://render.com) wybierz **New** → **Blueprint**).
2. Zaloguj się kontem **GitHub** (lub załóż konto przez GitHub).
3. Jeśli Render poprosi, **autoryzuj dostęp** do repozytorium `jarzombek12-spec/czat-grupowy`.
4. Sprawdź podgląd Blueprintu (serwis `czat-grupowy`, plan *Free*, komenda startu `npm start`) i kliknij **Apply**.
5. Poczekaj na zakończenie buildu. Publiczny adres będzie miał postać `https://czat-grupowy.onrender.com` (jeśli nazwa jest zajęta, Render doda przyrostek, np. `https://czat-grupowy-xxxx.onrender.com`).

Render ustawia zmienną `PORT`; serwer nasłuchuje na `0.0.0.0` i tym porcie. Ścieżki `DATA_DIR` i `UPLOADS_DIR` są ustawione w `render.yaml` (domyślnie katalogi `data/` i `uploads/` w katalogu aplikacji).

**Ważne ograniczenia planu Free:**

- Dysk jest **efemeryczny**. Wiadomości i wgrane obrazy **znikają** po ponownym wdrożeniu, restarcie instancji oraz po uśpieniu serwisu (brak ruchu przez ok. 15 minut — kolejna wizyta budzi serwis od zera, z pustym czatem). To nie jest trwała pamięć; płatny plan z dyskiem (persistent disk) byłby potrzebny, żeby dane przeżywały restart.
- Pierwsze wejście po uśpieniu może potrwać kilkanaście sekund (cold start).
- Aplikacja **nie ma kont ani haseł**: każdy, kto zna link, może dołączyć do czatu.

### Inne środowiska

- Aplikacja potrzebuje **trwałego procesu Node.js** i (jeśli dane mają przetrwać) **trwałego dysku** (`DATA_DIR`, `UPLOADS_DIR`). Pasuje do VPS-a, Raspberry Pi, Railway, Fly.io z podpiętym wolumenem itp. Nie nadaje się do platform bezserwerowych (np. Vercel/Netlify Functions), bo wymaga stałych połączeń WebSocket.
- Uruchom za reverse proxy (nginx, Caddy) z HTTPS i obsługą WebSocket (`Upgrade` / `Connection`). Przykład dla nginx: `proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`.
- Proces warto uruchamiać pod `systemd` lub `pm2`.
- Jedna instancja procesu: baza w pliku JSON nie jest przeznaczona do skalowania poziomego.
- Kopie zapasowe (na własnym serwerze): skopiuj `data/db.json` i katalog `uploads/`.

## Publiczny link (tymczasowy, na tej maszynie)

Aby udostępnić czat pod publicznym adresem HTTPS (bez konta i opłat), na tej maszynie:

```bash
./scripts/start-public.sh
```

Skrypt uruchamia serwer i tunel Cloudflare Quick Tunnel w tle (z pętlą restartu) i wypisuje adres `https://….trycloudflare.com`. WebSocket (Socket.IO) działa przez ten tunel.

Uwagi:
- To **tymczasowy** link, nie stały hosting. Przy restarcie tunelu albo maszyny adres się zmienia — uruchom skrypt ponownie, żeby dostać nowy.
- Nie ma kont ani haseł: **każdy, kto ma link, może dołączyć do czatu**.
- Dane zostają na tej maszynie w katalogach `data/` i `uploads/`.

## Licencja

MIT
