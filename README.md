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

- Node.js 18 lub nowszy.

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

## Wdrożenie (uwagi)

- Aplikacja potrzebuje **trwałego procesu Node.js** i **zapisywalnego dysku** (`data/` i `uploads/`). Pasuje do VPS-a, Raspberry Pi, Railway, Render, Fly.io z podpiętym wolumenem itp. Nie nadaje się do platform bezserwerowych (np. Vercel/Netlify Functions), bo wymaga stałych połączeń WebSocket.
- Na hostingach z efemerycznym dyskiem podepnij wolumen i ustaw `DATA_DIR` oraz `UPLOADS_DIR` na jego ścieżki, inaczej dane znikną po restarcie.
- Uruchom za reverse proxy (nginx, Caddy) z HTTPS i włączoną obsługą WebSocket (nagłówki `Upgrade`/`Connection`). Przykład dla nginx: `proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`.
- Proces warto uruchamiać pod `systemd` lub `pm2`, aby wstawał po awarii.
- Jedna instancja procesu: baza w pliku JSON nie jest przeznaczona do skalowania poziomego.
- Aplikacja **nie ma kont ani haseł**: pseudonim służy tylko do wyświetlania, a prawo do edycji wiadomości wiąże losowy identyfikator zapisany w przeglądarce. Jeśli wystawiasz czat publicznie, rozważ dodanie hasła do pokoi lub limitów zapytań.
- Kopie zapasowe: wystarczy skopiować `data/db.json` i katalog `uploads/`.

## Licencja

MIT
