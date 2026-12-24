# Architectural Decision Records (ADR)

## ADR-001: Architektura gry quizowej TV + Telefony (MVP)
- **Data**: 2026-12-22
- **Status**: Zaakceptowane

### Kontekst
Celem jest stworzenie lokalnej gry imprezowej analogicznej do *Wiedza to potęga*, działającej na zwykłym telewizorze (przeglądarka TV lub udostępnienie karty) i sterowanej telefonami graczy w sieci LAN, z możliwością późniejszego rozszerzenia o Google Cast Web Receiver.

### Decyzja
1. **Stack**: Node.js + Express + Socket.IO (backend) oraz React + Vite (frontend) w jednym repozytorium TypeScript ze wspólnymi typami w `shared/types.ts`.
2. **Synchronizacja stanu**: Autorytatywny silnik gry po stronie serwera (`server/gameEngine.ts`) przechowuje stan pokoi w pamięci, zarządza timerami faz (`LOBBY -> VOTING -> POWERUP_SELECT -> QUESTION -> REVEAL -> LEADERBOARD -> PODIUM`) i rozsyła pełną projekcję publicznego stanu pokoju (`room:state`) przez Socket.IO.
3. **Odporność na telefony**: Każdy gracz otrzymuje trwałe `playerId` w `localStorage`, co pozwala bezpiecznie wrócić do trwającej gry po wygaszeniu ekranu telefonu.
4. **Dostępność w LAN**: Serwer wykrywa lokalny adres IPv4 interfejsu sieciowego (`os.networkInterfaces()`) i generuje docelowy adres `/join?room=XXXX` renderowany jako kod QR na ekranie TV.
5. **Baza pytań**: Lokalny plik JSON (`data/questions.pl.json`) podzielony na kategorie, ładowany przez `QuestionStore`, dzięki czemu gra działa bez zewnętrznego API i bez opóźnień, a w przyszłości można dodać importer (np. Open Trivia DB).

### Konsekwencje
- Proste uruchomienie (`npm run dev` lub `npm run build && npm start`) bez bazy danych.
- Widok `/tv` nie wymaga pilota do rozpoczęcia gry — pierwszy gracz (Host) może wystartować rozgrywkę z telefonu.
- Stan pokoi jest ulotny (w pamięci RAM), co jest wystarczające dla sesji imprezowych w sieci lokalnej.

## ADR-002: Wybór kategorii w lobby, blokada powtórek i baza 200 pytań
- **Data**: 2026-12-22
- **Status**: Zaakceptowane

### Kontekst
Po pierwszych testach na telewizorze Google TV pojawiła się potrzeba większej różnorodności pytań, zapobiegania powtarzaniu tej samej kategorii w kolejnych rundach oraz wyboru interesujących kategorii przed startem gry.

### Decyzja
1. **Baza pytań**: Rozbudowano `data/questions.pl.json` do 200 pytań w 10 kategoriach (po 20 pytań o mieszanym poziomie trudności).
2. **Wybór kategorii w lobby**: `GameEngine` przechowuje `enabledCategoryIds` (domyślnie wszystkie 10, minimum 1). Zarówno ekran TV, jak i telefon Hosta mogą włączać/wyłączać kategorie w `LOBBY` przez zdarzenie `room:set_categories`. Gdy aktywna jest tylko 1 kategoria, silnik pomija fazę `VOTING`.
3. **Brak powtórek pod rząd**: `GameEngine` zapamiętuje `lastCategoryId` i przekazuje je do `QuestionStore.pickVotingCategories` jako `excludeCategoryId`, dzięki czemu ta sama kategoria nie pojawi się dwa razy pod rząd (o ile dostępna jest więcej niż 1 kategoria).

### Konsekwencje
- Każda runda z co najmniej 2 wybranymi kategoriami gwarantuje zmianę tematyki.
- Interfejs TV utrzymuje kompaktowe kafelki kategorii, aby mieściły się w widoku `100dvh` przeglądarek TV (np. TV Bro).

## ADR-003: Warstwa StorageProvider, 48h trwałość sesji i własne bazy pytań
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst
Po uruchomieniu wersji MVP pojawiły się dwie potrzeby: odporność aktywnych pokoi na restart serwera (z automatycznym sprzątaniem starych sesji) oraz możliwość tworzenia i wybierania własnych baz pytań bez ingerencji w plik `data/questions.pl.json`. Jednocześnie architektura zapisu powinna umożliwiać bezbolesną migrację z lokalnego dysku do chmurowego object storage (Cloudflare R2 / Azure Blob Storage) oraz przyszłą autoryzację użytkowników.

### Decyzja
1. **Abstrakcja `StorageProvider` (`server/storage.ts`)**: Wprowadzono minimalistyczny interfejs klucz–wartość JSON (`getJson`, `putJson`, `delete`, `listKeys`) z implementacją `LocalFileStorage` (atomowy zapis przez plik tymczasowy + `rename`, walidacja ścieżek przed path traversal, automatyczne usuwanie pustych katalogów). Układ kluczy oparty o prefiksy (`sessions/...`, `decks/...`) odwzorowuje bezpośrednio strukturę bucketów S3/R2 i kontenerów Azure Blob.
2. **48-godzinna trwałość sesji (`server/sessionStore.ts`)**: `GameEngine` eksportuje i odtwarza migawki pokoi (`RoomSnapshot`), zapisywane w folderach dziennych UTC `sessions/YYYY-MM-DD/<ROOM_CODE>.json`. Przy starcie serwera wczytywane są pokoje nie starsze niż 48h, wznawiane są aktywne timery faz, a wygasłe pliki są usuwane przy starcie i cyklicznie co godzinę.
3. **Własne bazy pytań (`server/deckStore.ts`, `/api/decks`, `/decks`)**: `DeckStore` przechowuje zestawy pytań pod kluczami `decks/<deckId>.json` ze ścisłą walidacją (min. 1 kategoria, min. 1 pytanie, 4 niepuste odpowiedzi, `correctIndex` 0–3) i polem `ownerId` (domyślnie `'local'`, gotowe pod przyszłe konta i subskrypcje). `GameEngine.setActiveDeck` pozwala przełączać aktywną bazę per pokój w fazach `LOBBY` i `PODIUM` (przez zdarzenie Socket.IO `room:set_deck` dostępne dla TV oraz Hosta), zapisuje `activeDeckId` w migawce pokoju i bezpiecznie wraca do domyślnej bazy 200 pytań, jeśli wybrany zestaw został usunięty przed restartem.

### Konsekwencje
- Restart serwera nie przerywa aktywnej rozgrywki — gracze mogą ponownie połączyć się do istniejącego pokoju z zachowaniem wyników i wybranej bazy pytań.
- Użytkownicy mogą tworzyć, edytować i usuwać własne zestawy pytań z poziomu widoku `/decks` na komputerze i telefonie oraz wybierać je bezpośrednio w lobby TV/Hosta.
- Przejście na Cloudflare R2 lub Azure Blob Storage w przyszłości wymaga jedynie dostarczenia nowej klasy implementującej `StorageProvider`, bez zmian w `SessionStore`, `DeckStore` i `GameEngine`.

## ADR-004: Bezhasłowe logowanie e-mail (6-cyfrowy OTP) na StorageProvider + model własności baz pytań
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst
Własne bazy pytań (`/decks`) wymagają przypisania do konkretnego użytkownika oraz ochrony przed modyfikacją lub odczytem prywatnych zestawów przez osoby trzecie, przy zachowaniu zerowych dodatkowych zależności npm, prostego procesu logowania na telefonie oraz pełnej zgodności z warstwą `StorageProvider` (gotową pod migrację na R2/Blob).

### Decyzja
1. **Bezhasłowy OTP e-mail (`server/authStore.ts`)**:
   - Rekordy użytkowników zapisywane są pod `auth/users/<userId>.json`, indeks e-mail pod `auth/emails/<sha256(email)>.json`, jednorazowe kody OTP pod `auth/otp/<sha256(email)>.json` (6 cyfr, TTL 10 min, maks. 5 błędnych prób, porównanie `crypto.timingSafeEqual`), a sesje pod `auth/sessions/<sha256(token)>.json` (TTL 30 dni).
   - Wysyłka e-mail realizowana jest przez natywne `fetch` do API Resend (`RESEND_API_KEY`, `AUTH_FROM_EMAIL`). W środowisku bez `RESEND_API_KEY` kod jest logowany w konsoli i zwracany jako `devCode`, co pozwala testować logowanie od razu lokalnie.
2. **Sesja w ciasteczku HTTP-only**:
   - Token sesji przechowywany jest w ciasteczku `wtp_session` (`HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`, z flagą `Secure` dla połączeń HTTPS), parsowanym bez zewnętrznych bibliotek zarówno w Express (`/api/auth/*`, `/api/decks/*`), jak i w handshake Socket.IO (`room:set_deck`).
3. **Własność i widoczność baz pytań (`visibility: 'private' | 'public'`)**:
   - Nowe bazy tworzone przez zalogowanego użytkownika otrzymują `ownerId: user.id` i domyślnie `visibility: 'private'` (z możliwością przełączenia na `'public'`, widoczną również na niezalogowanym TV).
   - Dotychczasowe bazy z `ownerId === 'local'` bez jawnego pola `visibility` traktowane są jako `'public'`, aby zachować wsteczną kompatybilność.
   - `POST /api/decks` wymaga zalogowania (`401`), `PUT`/`DELETE /api/decks/:id` wymagają bycia właścicielem (`401`/`403`), a `GET /api/decks`, `GET /api/decks/:id` oraz `room:set_deck` dopuszczają wyłącznie bazy publiczne/legacy oraz prywatne bazy zalogowanego właściciela.

### Konsekwencje
- Zero nowych zależności npm i pełne przeniesienie danych autoryzacji na `StorageProvider`.
- Zalogowany Host na telefonie widzi swoje prywatne bazy pytań w lobby i może uruchomić z nich grę na TV bez udostępniania ich publicznie.
- Użytkownicy chcący korzystać z własnej bazy bezpośrednio na niezalogowanej przeglądarce TV mogą oznaczyć ją jako `Publiczna`.

## ADR-005: Migracja autoryzacji z lokalnego OTP na Clerk (`@clerk/clerk-react` v5 + `@clerk/express` v1)
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst
Tymczasowy mechanizm lokalnego OTP e-mail (`server/authStore.ts`) wymagał utrzymywania własnej infrastruktury wysyłki maili, zarządzania sesjami, ciasteczkami i kodami jednorazowymi. Potrzebne było sprawdzone rozwiązanie produkcyjne obsługujące konta twórców własnych baz pytań, zgodne z Node 18 i zachowujące zerowe tarcie (brak logowania) dla ekranu TV i graczy na telefonach.

### Decyzja
1. **Zależności zgodne z Node 18**: Zastosowano `@clerk/clerk-react@^5` (Core 2) po stronie klienta oraz `@clerk/express@^1` po stronie backendu, ładowanie konfiguracji przez `dotenv/config` w `server/index.ts` i `envDir: '..'` w `vite.config.ts`. Usunięto `server/authStore.ts`, `server/authStore.test.ts`, endpointy `/api/auth/*` oraz obsługę ciasteczka `wtp_session`.
2. **Ochrona REST API (`/api/decks`)**: Express używa `clerkMiddleware()` i `getAuth(req).userId`. Klient (`DecksPage`, `PlayerPage`) wysyła nagłówek `Authorization: Bearer <token>` pobrany przez `getToken()` z `useAuth()`. Model uprawnień pozostaje spójny: bazy publiczne i legacy (`ownerId === 'local'`) są dostępne bez logowania, natomiast tworzenie (`POST`) i modyfikacja/usuwanie (`PUT`/`DELETE`) oraz odczyt baz prywatnych wymagają zgodnego `userId`.
3. **Autoryzacja Socket.IO (`room:set_deck`)**: Zdarzenie `room:set_deck` przyjmuje opcjonalny `token` JWT (wysyłany przez zalogowanego Hosta z `PlayerPage`). Serwer weryfikuje token przy pomocy `verifyToken` z `@clerk/express` (z `CLERK_SECRET_KEY`), uzyskując `payload.sub` jako `userId`, i dopuszcza wybór bazy publicznej/legacy lub prywatnej należącej do tego użytkownika.
4. **Zerowe tarcie dla graczy i TV**: Widoki `/tv` i `/join` działają w 100% bez logowania. Na stronie głównej dodano dyskretny przycisk logowania / `UserButton` w narożniku, a `/decks` prezentuje komponenty Clerk (`SignInButton`, `SignUpButton`, `UserButton`) dla twórców baz.

### Konsekwencje
- Usunięto własny kod kryptograficzny i sesyjny, przenosząc zarządzanie tożsamością, sesjami i UI logowania do Clerk.
- TV i niezalogowani gracze nadal dołączają do gry przez kod QR lub kod pokoju bez zakładania konta.
- Zalogowany Host na telefonie może pobierać i aktywować swoje prywatne bazy pytań w lobby przez Bearer JWT i weryfikację tokena w `room:set_deck`.
- Zaktualizowano SDK do **Clerk Core 3** (`@clerk/react` + najnowszy `@clerk/express`, komponent `<Show when="signed-in|signed-out">`) uruchomionego na **Node 24** (`~/.nvm/versions/node/v24.13.0`), ponieważ nowe aplikacje w Clerk wymagają Core 3.

## ADR-006: Ściśle prywatne bazy użytkowników i zgłaszanie do admina
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst
Publiczne udostępnianie baz tworzonych przez użytkowników niosło ryzyko wyświetlania niemoderowanych treści na niezalogowanych ekranach TV. Potrzebny był prostszy i bezpieczniejszy model własności baz pytań z opcjonalną ścieżką zgłoszenia zestawu do moderacji.

### Decyzja
1. **Brak publicznych baz użytkowników**: Usunięto pole `visibility` z `CustomDeck` i `CustomDeckSummary`. Wszystkie własne bazy pytań są ściśle prywatne i przypisane do `ownerId`:
   - `GET /api/decks` zwraca `{ decks: [] }` dla niezalogowanych oraz wyłącznie bazy należące do `userId` (`DeckStore.listByOwner`) dla zalogowanych.
   - `GET/PUT/DELETE /api/decks/:id` oraz `POST /api/decks/:id/submit` wymagają zalogowanego użytkownika będącego właścicielem bazy (`401`/`403`/`404`).
   - Zdarzenie Socket.IO `room:set_deck` z niepustym `deckId` wymaga zweryfikowanego tokena Clerk, którego `sub === deck.ownerId` (reset do domyślnej bazy 200 pytań przy `deckId: null` pozostaje dostępny dla TV i Hosta).
2. **Zgłaszanie do admina (`POST /api/decks/:id/submit`)**: Dodano pole `submittedToAdminAt?: number | null` oraz metodę `DeckStore.submitToAdmin(id, ownerId)`, która oznacza bazę jako zgłoszoną i zapisuje rekord moderacyjny w `deck-submissions/<id>.json` na `StorageProvider`.
3. **UI**: Usunięto przełącznik widoczności z `/decks` i dodano przycisk `📨 Zgłoś do admina` (zmieniający się w `✅ Zgłoszono do admina`). W lobby TV usunięto listę rozwijaną baz pytań i zastąpiono ją kompaktowym znacznikiem aktywnej bazy (`✨ Baza: ...`), gdy Host wybierze własną bazę z telefonu.

### Konsekwencje
- Ekran TV pozostaje wolny od niemoderowanych treści użytkowników, a jednocześnie wyświetla nazwę aktywnej prywatnej bazy wybranej przez zalogowanego Hosta.
- Administrator otrzymuje ustrukturyzowaną kolejkę zgłoszeń w `deck-submissions/<id>.json` bez dodatkowej bazy danych.

## ADR-007: Wspólna pula quizów wielu graczy w lobby (`QuestionStore.compose`)
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst
Wcześniejszy model pojedynczej aktywnej bazy (`activeDeckId` / `room:set_deck`) pozwalał jedynie Hostowi zastąpić domyślną pulę pytań jedną własną bazą. W grze imprezowej wielu znajomych może chcieć dorzucić własne prywatne zestawy pytań do wspólnej rozgrywki i połączyć je ze sobą oraz z bazą 200 pytań.

### Decyzja
1. **Kompozycja puli pytań (`QuestionStore.compose`)**: Wprowadzono `QuestionStore.compose(baseStore, decks)`, który łączy opcjonalną bazę domyślną z listą prywatnych baz `CustomDeck[]`. Kategorie i pytania z baz użytkowników otrzymują przestrzenie nazw `deck:<deckId>:<catId>` oraz `deck:<deckId>:<questionId>`, co eliminuje kolizje identycznie nazwanych kategorii (np. „Film”) między różnymi graczami.
2. **Stan pokoju i trwałość (`RoomDeckRef`, `addedDecks`, `includeDefaultBank`)**: Zastąpiono `activeDeckId`/`activeDeckName` w `RoomStatePublic` oraz `RoomSnapshot` polami `addedDecks: RoomDeckRef[]` i `includeDefaultBank: boolean` (domyślnie `true`). `GameEngine` udostępnia operacje `addDeckToRoom`, `removeDeckFromRoom` (z automatycznym przywróceniem `includeDefaultBank = true` po usunięciu ostatniej bazy gracza) oraz `setIncludeDefaultBank` (dozwolone wyłączenie tylko przy co najmniej jednej bazie w pokoju). `restoreSnapshots` przyjmuje resolver `(deckId) => CustomDeck | null` i odbudowuje złożony `QuestionStore` po restarcie.
3. **Zdarzenia Socket.IO per gracz**: Zastąpiono `room:set_deck` zdarzeniami:
   - `room:add_deck`: dostępne dla każdego gracza w pokoju ze zweryfikowanym JWT Clerk (`sub === deck.ownerId`).
   - `room:remove_deck`: dostępne dla TV, Hosta lub autora dodanego quizu (`addedByPlayerId`).
   - `room:set_default_bank`: dostępne dla TV i Hosta (`canControlRoom`).
4. **UI Lobby i Podium**: Każdy gracz na telefonie widzi kompaktowy panel „✨ Quizy graczy w pokoju” z możliwością dorzucania swoich baz (lub szybkiego logowania modalem Clerk bez opuszczania pokoju) oraz usuwania własnych baz, a ekran TV wyświetla kompaktowe pigułki dodanych quizów i przełącznik domyślnej puli w granicach `100dvh`.

### Konsekwencje
- Wszyscy gracze w pokoju mogą współtworzyć wspólną pulę pytań bez udostępniania swoich prywatnych baz publicznie.
- Kolizje nazw i identyfikatorów kategorii/pytań między bazami różnych graczy są konstrukcyjnie wyeliminowane.
- Migawki 48h w pełni odtwarzają skład wspólnej puli oraz ustawienie bazy domyślnej po restarcie serwera.

## ADR-008: Jasny interfejs TV i kontrolera inspirowany Stitch
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst
Projekt Stitch przedstawia spójne, rodzinne studio teleturnieju na telewizorze i telefonach. Istniejąca gra ma dodatkowe fazy i ustawienia, których nie można pominąć przy zmianie wyglądu.

### Decyzja
Widoki TV i gracza otrzymują jasną paletę, wyraziste obramowania i duże kolorowe karty inspirowane Stitch. Style są ograniczone do tych widoków; dotychczasowe zdarzenia, fazy, przeszkadzajki i konfiguracja quizów pozostają bez zmian. Wynik na telefonie pokazuje miejsce wyliczone z tego samego rankingu co TV.

### Konsekwencje
- Interfejs pozostaje czytelny na TV i ekranach dotykowych, a istniejące funkcje nie są zastępowane statycznym prototypem.
- Strona główna i edytor quizów zachowują dotychczasowy wygląd.

## ADR-009: Strona główna i FAQ w stylu Stitch
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst i decyzja
Strona główna otrzymuje stylistykę spójną z TV i kontrolerem, zachowując istniejące ścieżki do gry, quizów i logowania. Sekcja FAQ korzysta z natywnych elementów `details` i opisuje faktyczne zasady gry. Przycisk ekranu TV otwiera okno z instrukcją połączenia i opcją użycia bieżącego urządzenia jako TV.

### Konsekwencje
- Instrukcja rozpoczęcia gry i odpowiedzi na pytania są dostępne również na telefonach i z klawiatury.
- Edytor quizów zachowuje dotychczasowy wygląd.

## ADR-010: Globalny motyw konfigurowany na serwerze
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Kontekst i decyzja
Gra ma oferować wygląd klasyczny i świąteczny, domyślnie świąteczny. Administrator wybiera motyw zmienną `APP_THEME` na serwerze; punkt `/api/config` udostępnia wybór wszystkim klientom bez zapisu indywidualnych preferencji.

### Konsekwencje
- Zmiana wymaga restartu serwera i odświeżenia otwartych stron. Przy braku odpowiedzi konfiguracji stosowany jest motyw świąteczny.
- Motyw zmienia tylko prezentację i nie modyfikuje zasad rozgrywki.

## ADR-011: Podgląd linku Open Graph
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Decyzja
Statyczne metadane Open Graph i Twitter Card wskazują obraz 1200×628 oraz publiczny adres `https://ktotowie.pl/`, tak aby roboty komunikatorów mogły odczytać podgląd bez uruchamiania JavaScriptu.

### Konsekwencje
- Przy zmianie publicznej domeny należy zaktualizować adresy w `client/index.html`.
- Grafika jest niezależna od wybranego motywu gry.

## ADR-012: Lokalne statystyki rozgrywek
- **Data**: 2026-12-23
- **Status**: Zaakceptowane

### Decyzja
Silnik emituje zdarzenia rozpoczęcia i ukończenia gry oraz rozpoczęcia pytania
w wybranej kategorii. `GameStatsStore` zapisuje je kolejno i atomowo w lokalnym
`data/statistics/games.json`, z losowym identyfikatorem gry zachowywanym w migawce.
Plik zawiera liczbę graczy na starcie, ale nie zawiera danych identyfikujących graczy.
Kategorie własnych quizów są łączone w jedną grupę bez ich nazw.

### Konsekwencje
- Statystyki są prywatnym plikiem lokalnym, bez endpointu ani zewnętrznej analityki.
- Powtórzone zdarzenia tej samej gry i rundy nie zwiększają liczników. Statystyki
  dotyczą jednej instancji serwera; błędy zapisu są logowane, a gra kontynuuje.

## ADR-013: Zdalny serwer MCP (`/mcp`) z OAuth 2.1 przez Clerka
- **Data**: 2026-12-24
- **Status**: Zaakceptowane

### Decyzja
Wystawiamy bezstanowy serwer MCP (Streamable HTTP, `@modelcontextprotocol/sdk`) pod adresem `/mcp` oraz metadane RFC 9728 pod `/.well-known/oauth-protected-resource` (i `/.well-known/oauth-protected-resource/mcp`), wskazujące na instancję Clerka (`clerk.ktotowie.pl`) z włączoną dynamiczną rejestracją klientów OAuth 2.1 (PKCE + JWT access tokens).
Autoryzacja używa `@clerk/express` (`getAuth(req, { acceptsToken: ['oauth_token', 'session_token'] })`), a wszystkie narzędzia MCP (`list_my_decks`, `get_deck`, `create_deck`, `add_questions`, `delete_question`, `delete_deck`, `submit_deck_for_review`) są ściśle izolowane do `ownerId === userId`.

### Konsekwencje
- Zalogowani użytkownicy mogą podłączyć `https://ktotowie.pl/mcp` w Claude, ChatGPT, Cursorze czy Copilocie bez ręcznego kopiowania kluczy API (zero dodatkowych kosztów w darmowym planie Clerka).
- Bezstanowy transport (`sessionIdGenerator: undefined`) jest odporny na restarty procesu i działa stabilnie za tunelem Cloudflare.

## ADR-014: Migracja warstwy `StorageProvider` na Azure Blob Storage z wersjonowaniem
- **Data**: 2026-12-24
- **Status**: Zaakceptowane

### Kontekst
Dane aplikacji (prywatne bazy pytań `decks/`, zgłoszenia `deck-submissions/`, sesje pokoi `sessions/` i statystyki `statistics/`) były dotychczas zapisywane lokalnie w katalogu `data/` (`LocalFileStorage`), bez automatycznej historii zmian i zewnętrznej kopii zapasowej.

### Decyzja
1. Utworzono w Azure (subskrypcja `Big One`, region `westeurope`) grupę zasobów `ktotowie` oraz konto `ktotowiestorage` (`Standard_LRS`, `StorageV2`, TLS 1.2+, brak dostępu publicznego) z włączonym wersjonowaniem blobów (`isVersioningEnabled: true`) i prywatnym kontenerem `ktotowie-data`.
2. Dodano implementację `AzureBlobStorage` (`@azure/storage-blob`) oraz fabrykę `createStorageProvider` w `server/storage.ts`.
3. Gdy ustawiona jest zmienna `AZURE_STORAGE_CONNECTION_STRING` (opcjonalnie `AZURE_STORAGE_CONTAINER`, domyślnie `ktotowie-data`), serwer używa `AzureBlobStorage`; bez niej zachowuje fallback na `LocalFileStorage` dla lokalnego developmentu i testów.
4. Przeniesiono istniejące pliki `data/decks/*` i `data/sessions/*` do kontenera `ktotowie-data`.

### Konsekwencje
- Każda nadpisana wersja bazy pytań użytkownika lub pliku danych automatycznie zachowuje poprzednią wersję w Azure Blob Storage.
- `DeckStore`, `SessionStore` i `GameStatsStore` pozostały niezmienione dzięki wspólnemu interfejsowi `StorageProvider`.

## ADR-015: Telemetria Azure Application Insights (serwer + klient)
- **Data**: 2026-12-24
- **Status**: Zaakceptowane

### Kontekst
Aplikacja miała dotychczas jedynie logi na `stdout`/`stderr` procesu Node oraz agregowane statystyki gier w `statistics/games.json` (`GameStatsStore`), bez scentralizowanego monitoringu żądań HTTP, błędów po stronie przeglądarki ani metryk użycia.

### Decyzja
1. W grupie zasobów `ktotowie` (`westeurope`) utworzono Log Analytics Workspace `ktotowie-logs` (retencja 30 dni) oraz Application Insights `ktotowie-insights`.
2. **Serwer (`server/telemetry.ts`)**: dodano SDK `applicationinsights` inicjalizowane na starcie z `APPLICATIONINSIGHTS_CONNECTION_STRING` (`cloudRole: ktotowie-server`), zbierające żądania HTTP, zależności, wyjątki, logi konsoli oraz zdarzenia biznesowe (`game_started`, `game_completed`).
3. **Klient (`client/src/telemetry.ts`)**: dodano `@microsoft/applicationinsights-web` (`ai.cloud.role: ktotowie-client`), inicjalizowane z `VITE_APPINSIGHTS_CONNECTION_STRING` lub dynamicznie z `/api/config`, z automatycznym śledzeniem widoków SPA, zapytań `fetch` i nieobsłużonych błędów JS/Promise.

### Konsekwencje
- Pełna obserwowalność błędów i ruchu zarówno z backendu, jak i z przeglądarek TV/telefonów w jednym miejscu (Azure Portal → `ktotowie-insights`).
- Brak `APPLICATIONINSIGHTS_CONNECTION_STRING` bezpiecznie wyłącza telemetrię w testach i lokalnym developmentcie.

## ADR-016: Harmonogram przeszkadzajek, opcja pominięcia, slider rund (do 20), limit 10 graczy i rewanż przez lobby
- **Data**: 2026-12-24
- **Status**: Zaakceptowane

### Kontekst
Przeszkadzajki uruchamiane w każdej rundzie spowalniały tempo rozgrywki i wymuszały atak na innego gracza. Brakowało też wyboru dłuższych gier (powyżej 8–10 rund), gry w większym gronie (do 10 osób) oraz możliwości dołączenia nowych graczy przy ponownej grze.

### Decyzja
1. **Harmonogram przeszkadzajek (`buildPowerUpRounds` / `isPowerUpRound` w `server/gameEngine.ts`)**: Faza `POWERUP_SELECT` uruchamia się rzadziej na początku (co 3 rundy), coraz częściej bliżej końca (co 2, potem co 1 rundę) i zawsze w rundzie finałowej (przy co najmniej 2 graczach).
2. **Opcja „Nie rzucaj przeszkadzajki”**: `submitPowerUpTarget` przyjmuje `targetPlayerId: null` (zapisywane w `powerUpSkipped`), pozwalając pominąć atak i przyspieszyć przejście do pytania.
3. **Slider rund i limit graczy (`shared/types.ts`)**: Wspólne stałe `MAX_ROUNDS = 20` i `MAX_PLAYERS = 10`; zastąpiono przyciski wyboru rund sliderem `<input type="range" min="1" max="20">` w lobby i na podium (TV oraz telefon Hosta).
4. **Dołączanie nowych graczy przy ponownej grze**: `joinRoom` dopuszcza nowych graczy również w fazie `PODIUM`, a przycisk „Zagraj jeszcze raz” na ekranie podium przenosi pokój do `LOBBY` z zachowaniem dotychczasowych graczy i ustawień oraz widocznym kodem QR.

### Konsekwencje
- Tempo gry rośnie wraz z jej przebiegiem i zawsze kulminuje przeszkadzajkami w finale.
- Nowi gracze mogą dołączyć do istniejącej ekipy przed kolejną rozgrywką bez zakładania nowego pokoju.

## ADR-017: Konteneryzacja serwera produkcyjnego w Dockerze (`Dockerfile` + `docker-compose.yml`)
- **Data**: 2026-12-24
- **Status**: Zaakceptowane

### Kontekst
Po restarcie maszyny serwer aplikacji nie uruchamiał się automatycznie (w przeciwieństwie do kontenera `cloudflared` i pozostałych usług w Dockerze), a na hoście domyślny `PATH` wskazywał na Node `v18` zamiast wymaganego `v24`. Dodatkowo brak limitów zasobów i brak pliku swap na VM doprowadził do zawieszenia maszyny przy buildzie.

### Decyzja
1. **Multi-stage `Dockerfile` (`node:24-slim`)**: Etap `builder` buduje klienta Vite (przyjmując `VITE_CLERK_PUBLISHABLE_KEY` i `VITE_APPINSIGHTS_CONNECTION_STRING` jako `ARG`) oraz serwer TypeScript; etap `runner` instaluje wyłącznie zależności produkcyjne (`npm ci --omit=dev`) i kopiuje `dist/`, `dist-server/` oraz `data/questions.pl.json`.
2. **`docker-compose.yml`**: Pojedyncza usługa `ktotowie` z `restart: unless-stopped`, mapowaniem `3001:3001` (zgodnym z istniejącym tunelem `cloudflared` bez zmian w Cloudflare), `env_file: .env`, limitem pamięci `mem_limit: 512m` oraz wbudowanym `healthcheck` na `http://127.0.0.1:3001/`.
3. **`.dockerignore`**: Wyklucza `node_modules`, artefakty builda, `.git`, `.env` oraz lokalne katalogi danych (`data/decks`, `data/sessions`, `data/statistics`).

### Konsekwencje
- Gra wstaje automatycznie po restarcie VM lub awarii procesu, bez potrzeby osobnej usługi `systemd`.
- Wersja Node.js (`24`) jest przypięta w obrazie i niezależna od konfiguracji `nvm` na hoście.
- Wdrożenie nowej wersji sprowadza się do `docker compose up -d --build`.








