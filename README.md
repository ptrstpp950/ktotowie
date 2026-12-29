# Kto to wie (TV + Telefony)

Imprezowa gra quizowa inspirowana *Wiedza to potęga* — działa na dowolnym TV z przeglądarką (lub przez przesłanie karty z Chrome) i telefonami graczy (przez internet lub w sieci lokalnej).

## Funkcje MVP
- **Ekran TV (`/tv`)**: kod QR do szybkiego dołączania, 4-znakowy kod pokoju, wybór liczby rund, pytania z timerem, ranking i podium.
- **Kontroler na telefon (`/join`)**: wybór nicku i awatara, głosowanie na kategorię, rzucanie przeszkadzajek i odpowiadanie.
- **Przeszkadzajki**:
  - ❄️ **Mróz** — rozbij lód (3 stuknięcia na przycisku), zanim odpowiesz.
  - 🟢 **Szlam** — zetrzyj 4 plamy szlamu z ekranu.
  - 💣 **Bomba** — rozbrój 3 bomby przed udzieleniem odpowiedzi.
- **Lokalna baza pytań po polsku** (`data/questions.pl.json` — 4 kategorie, 32 pytania).

## Uruchomienie lokalne

```bash
npm install
npm run dev
```

1. Otwórz na TV (lub komputerze podłączonym do TV): `http://<TWOJE_IP_LAN>:5173/tv`
2. Zeskanuj kod QR telefonami w tej samej sieci Wi-Fi.
3. Pierwszy gracz (lub ekran TV) klika **Rozpocznij grę**.

## Wersja produkcyjna (jeden serwer)

```bash
npm run build
npm start
```

Serwer wystawi wtedy całość na porcie `3001` (`http://<TWOJE_IP_LAN>:3001/tv`).

## Uruchomienie w Dockerze (produkcja z autorestartem)

```bash
docker compose up -d --build
```

- Kontener `ktotowie` używa Node 24 (`node:24-slim`), mapuje `3001:3001`, ma `restart: unless-stopped`, limit pamięci `512m` oraz wbudowany `healthcheck`.
- Zmienne runtime są wczytywane z pliku `.env`, a zmienne `VITE_*` (`VITE_CLERK_PUBLISHABLE_KEY`, `VITE_APPINSIGHTS_CONNECTION_STRING`) są przekazywane jako `build.args` w czasie budowania obrazu.
- Podgląd logów: `docker compose logs -f ktotowie`.

## Motyw

Motyw jest wspólny dla wszystkich urządzeń i ustawiany na serwerze zmienną `APP_THEME`.
Domyślnie działa `christmas` (świąteczny); ustaw `APP_THEME=classic`, aby przywrócić
zwykły wygląd. Po zmianie uruchom ponownie serwer i odśwież otwarte strony.
Jeśli konfiguracja serwera jest niedostępna, interfejs korzysta z motywu świątecznego.

## Statystyki rozgrywek

Serwer zapisuje `data/statistics/games.json` lokalnie, bez panelu i zewnętrznych usług.
Plik zawiera liczbę rozpoczętych i ukończonych gier, sumę graczy oraz liczbę graczy
przy rozpoczęciu każdej gry, a także liczbę rozegranych rund w poszczególnych
kategoriach domyślnych. Kategorie z własnych quizów są zliczane wspólnie jako
„Własne kategorie”, bez zapisywania ich nazw. Liczba graczy obejmuje wszystkich
graczy w pokoju w chwili startu, również rozłączonych.

Zapisywane są losowe identyfikatory gier i daty, ale nie nicki, identyfikatory
graczy, kody pokoju ani odpowiedzi. Niedokończona gra nie zwiększa licznika
ukończonych. Plik nie jest publicznie udostępniany ani automatycznie usuwany;
warto go uwzględnić w kopii zapasowej. Zapis jest przeznaczony dla jednej
instancji serwera. W razie błędu zapisu gra działa dalej, a błąd pojawia się
w logu; zdarzenie może wtedy nie zostać zapisane.

## Dodawanie własnych pytań
Edytuj plik `data/questions.pl.json` — każda kategoria ma `id`, `name`, `emoji` oraz listę `questions` z polami `id`, `question`, `options` (4 odpowiedzi) i `correctIndex` (`0`–`3`).
