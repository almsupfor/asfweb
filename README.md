# Almtuna Supporterförening – almtunasupporter.se

Webbplats för Almtuna Supporterförening, som är fristående från Almtuna IS. Byggd med [Astro](https://astro.build) 7 som statisk sajt, publicerad med GitHub Pages bakom Cloudflare. Bortaresor, möten och medlemsregister ligger i [Supabase](https://supabase.com).

## Läs det här först

- **En push till `main` går live direkt**, även ändringar i adminsidan. Är du osäker, arbeta i en egen gren och öppna en pull request.
- **Kör `git pull` innan du börjar.** GitHub Actions sparar själv nya artiklar, resultat, trupper och tabeller som commits på `main`.
- **Förrådet är publikt.** Lägg aldrig in lösenord, hemliga nycklar eller personuppgifter, varken i filer, commit-meddelanden eller ärenden.

## Kom igång

Du behöver Node 22.22 eller senare i 22-serien. Kör `npm install` igen när `package-lock.json` har ändrats.

```
npm install
npm run dev      # http://localhost:4321
npm run build    # bygger till dist/, ska gå igenom före commit
```

Stilar i en sidas eget `<style>`-block kan tappas bort i `npm run dev`. Lägg stilar i `src/styles/global.css`.

## Åtkomst

Var och en har sin egen inloggning. Dela inte lösenord.

| Vad du ska göra | Vad du behöver |
|---|---|
| Ändra kod och innehåll | Inbjudan som collaborator till förrådet på GitHub. Slå på tvåfaktorsinloggning. |
| Lägga in resor, möten och medlemmar på `/admin` | Din e-postadress både som användare i Supabase Auth och i tabellen `public.admins`. Du loggar in med en kod som skickas med e-post. |
| Ändra databasen | Inbjudan till Supabase-projektet. |
| Ändra DNS | Tillgång till Cloudflare. |

Medlemsregistret och anmälningarna innehåller personuppgifter. Ge bara åtkomst till dem som behöver den för föreningens arbete.

## Ändra innehåll

### På `/admin` (ingen kod behövs)

- **Resor:** skapa och publicera bortaresor, se anmälda, markera betalda, kopiera länken till anmälan och exportera CSV. Anmälan kan ske i formuläret på sajten eller via en extern länk.
- **Möten:** årsmöte, extra föreningsmöte och medlemsmöte. Publicerade möten visas på `/moten`.
- **Medlemmar:** medlemsregister per säsong (1 juli–30 juni), anmälningar från `/bli-medlem` att godkänna, export till CSV och bekräftelsemejl. Listan går att filtrera på e-poststatus och sortera på efternamn, avgift och e-post.
- **Nyhetsbrev:** skriv och skicka brev till medlemmarna (kallas medlemsbrev på resten av sajten), med exempel på inledning, innehåll (supporterföreningen och herrlaget) och avslutning som hamnar i rätt ordning. Se *E-postbekräftelse för medlemmar*.
- **Logg:** vem som har gjort vad i `/admin`, se *Logg över administratörerna*.
- **Test:** checklista över saker som ska provas för hand, grupperad efter hur mycket provet påverkar, med anteckningsfält och knappen ”Kopiera resultat”. Adressen `/admin/#test` öppnar fliken direkt. Bockar och anteckningar sparas i webbläsaren (localStorage), inte i databasen. Punkterna står i listan `testGroups` överst i `src/pages/admin.astro`; ge en ny punkt ett nytt nummer och återanvänd aldrig ett gammalt.

Den gula remsan överst på sidorna visar av sig själv publicerade möten (från 14 dagar före) och nästa bortaresa (från 7 dagar före).

### I koden

| Ändring | Fil |
|---|---|
| Kontaktuppgifter, Facebook-grupp, meny | `src/data/site.ts` |
| Annat meddelande i den gula remsan | `src/data/meddelanden.ts` |
| Sånger | `src/pages/sanger.astro` |
| Ny sida | skapa en fil i `src/pages/` och lägg till den i `nav` i `src/data/site.ts` |
| Körtider till bortahallar (för föreslagen avgångstid) | `src/data/arenor.ts` |
| Färger och gemensamma stilar | `src/styles/global.css` (se även `DESIGN.md`) |

## Automatisk data

GitHub Actions (`.github/workflows/deploy.yml`) hämtar data, sparar ändringar i förrådet och bygger om sajten.

| Data | Kommando | När | Källa |
|---|---|---|---|
| Artiklar och poddavsnitt (I media) | `npm run media` | var tredje timme | mediernas RSS-flöden och några nyhetssidor |
| Matcher och resultat | `npm run matches` | var tredje timme, plus extra försök på kvällen | inklistrat schema, kalenderfil och TheSportsDB |
| Trupper och målvakter | `npm run squads` | en gång per dygn | statistik-API:t på almtuna.com |
| Damlagets, U20:s och U18:s matcher | `npm run team-matches` | en gång per dygn | klubbens spelschema på almtuna.com |
| Matchstatistik för herrlaget (målskyttar, målvakter) | `npm run box-scores` | efter varje seriematch, ungefär två anrop | statistik-API:t på almtuna.com |
| Serietabeller | `npm run tables` | en gång per dygn, herrlagets även efter Almtunas matcher | statistik-API:t på almtuna.com |

Vid en vanlig push körs `media` och `matches` inför bygget, men inget sparas i förrådet. Trupper och tabeller hämtas även när flödet startas för hand på GitHub.

- **Bara länkar till medierna:** rubrik, källa, datum och länk sparas, aldrig artikeltext. Nya RSS-källor läggs till i listan `FEEDS` i `scripts/fetch-media.mjs`.
- **Spelschemat synkas inte av sig självt.** Huvudkällan är klubbens lista, inklistrad som text i `src/data/schedule-official.txt` (från almtuna.com/game-schedule). Kalenderfilen `src/data/schedule.ics` fyller i det som saknas, främst träningsmatcher, och laddas ner på nytt med `npm run schedule`. Kör `npm run matches` efteråt.
- **Kalenderflödet** `/matcher/herrlaget.ics` byggs från samma schema som Matcher, så den som prenumererar får ändringarna när schemat har uppdaterats.
- **Matchtid som saknas** visas som ”19:00 (preliminärt)” på vardagar och annars som ”tid ej fastställd”.
- **U18-spelare namnges inte** på sajten, eftersom de flesta är minderåriga. U18 har bara matcher, resultat och tabell.
- **Matchsidorna** (`/matcher/ÅÅÅÅ-MM-DD`, för de andra lagen `/matcher/damlaget/…`, `/matcher/u20/…` och `/matcher/u18/…`) skapas av sig själva för varje spelad match, med sammanfattning, artikellänkar och en bild som visas när sidan delas. Målskyttarna räknas fram ur hur lagets spelarstatistik ändrats mellan två hämtningar (`src/data/match-stats.json`, fylls på av `npm run squads`) och visas bara när målen stämmer med resultatet. Har en hämtning missats i filen: kör `git fetch` och `npm run match-stats`, som bygger om den ur git-historiken. Klubbens egen statistik per match (`src/data/box-scores.json`) går före de uträknade siffrorna, som bara är reserv. Har klubben rättat en match i efterhand: `npm run box-scores -- ÅÅÅÅ-MM-DD` hämtar om den.
- **Klubben har sagt ja** till att statistik-API:t används. **Belasta det så lite som möjligt** och lägg inte till fler anrop utan att stämma av först.
- **Ny säsong:** säsongsår och serie-id:n står överst i skripten och i `src/data/lagen.ts`. U20 och U18 byter dessutom serie under säsongen, U20 i december (grundserie och fortsättningsserie). Tabellernas indelning (slutspel, play in, play out) står i `ZONES` i `src/data/tables.ts` och visas inte förrän den nya säsongens regler lagts in.

Mer detaljer finns i `.claude/skills/asf-data/SKILL.md`.

## Databasen (Supabase)

Projekt-URL och den publika nyckeln (`sb_publishable_…`) står i `src/data/supabase.ts`. Den nyckeln är gjord för att synas i webbläsaren, och behörighetsreglerna i databasen (RLS) avgör vad den får göra. **Service role-nyckeln, databaslösenordet och andra hemligheter får aldrig in i förrådet.**

- Slå på RLS för varje ny tabell.
- Anmälningar raderas automatiskt två år efter resans datum. Ändras tiden måste även texten på `/integritet` ändras.

### Migrationer

SQL-filerna i `supabase/migrations/` körs **för hand** i Supabase SQL Editor. En push kör dem inte. Filnamnen saknar nummer, så ordningen är:

1. `base_schema.sql`
2. `add_booking_paid_flag.sql`
3. `add_trip_external_url.sql`
4. `delete_old_bookings.sql`
5. `add_meetings.sql`
6. `add_members.sql`
7. `add_member_email_confirmation.sql`
8. `make_member_email_optional.sql`
9. `members_email_unique_again.sql`
10. `add_member_declined_mail.sql`
11. `set_delete_old_bookings_search_path.sql`
12. `refuse_past_trips_in_book_trip.sql`
13. `add_member_unsubscribe.sql`
14. `add_member_applications.sql`
15. `add_admin_log.sql` (körd 2027-01-01)

`base_schema.sql` är grunden (administratörer, resor och anmälningar), återskapad i efterhand från den skarpa databasen. **Den körs bara i ett nytt, tomt projekt**, aldrig i det befintliga.

Att tänka på i ett nytt projekt:

- Inga uppgifter följer med. Lägg in den första administratören för hand.
- `add_meetings.sql` lägger även in årsmötet 2026.
- Inloggningen kräver att mejlmallarna ”Magic link or OTP” och ”Confirm sign up” i Supabase innehåller `{{ .Token }}` (koden) i stället för länken, och att kodens längd är 6 siffror.
- Inställningar för inloggning, SMTP, hemligheter och edge-funktionen sätts upp separat.

### E-postbekräftelse för medlemmar

Från fliken Medlemmar i `/admin` kan man skicka ett mejl där medlemmen bekräftar sin adress och väljer om hen vill ha medlemsbrev. Mejlet går via [Resend](https://resend.com) genom edge-funktionen `supabase/functions/send-member-confirmation`, och länken leder till `/medlem/bekrafta`.

**Avregistrering från medlemsbrev:** varje medlem har en personlig länk `/medlem/avregistrera/?kod=<confirm_token>` där en knapp anropar `unsubscribe_member_mail()` (sätter `wants_mail` falskt och `declined_mail` sant, rör inget annat). Admin kopierar länken under ”Mer” > ”Avregistreringslänk (nyhetsbrev)” på varje medlem. 

**Medlemsanmälan på sajten:** formuläret på `/bli-medlem` anropar `apply_for_membership()` (öppen för anon, som `book_trip()`), som sparar namn, e-post och valet av medlemsbrev i `member_applications`. Tabellen kan bara läsas och raderas av admin. Funktionen avslöjar inte om adressen redan finns, tar högst 200 öppna anmälningar och har ett dolt fält mot robotar. I fliken Medlemmar visas anmälningarna överst; ”Lägg till som medlem” skapar medlemmen (utan betald avgift) och tar bort anmälan. Obehandlade anmälningar raderas efter 90 dagar av ett nattligt `pg_cron`-jobb (`delete-old-applications`). Migrationen `add_member_applications.sql` ska köras av en administratör i Supabase SQL Editor. Körd 2026-12-14.

**Nyhetsbrev (medlemsbrev):** i fliken Nyhetsbrev skriver man ämne och text och kan skicka ett testbrev till sig själv. Förslagen om herrlaget (senaste matchen, resultat, tabell, nästa matcher, artiklar, podden) räknas ut när sajten byggs, i `src/data/letterFacts.ts`. Resor och möten hämtas ur databasen: kommande, och de senaste 60 dagarna. Ett brev med [hakparentes] kvar går inte att skicka. Utskicket går genom edge-funktionen `supabase/functions/send-member-letter`: ett personligt mejl per medlem, med ”Hej förnamn!”, en hälsning och medlemmens egen avregistreringslänk (även som `List-Unsubscribe`-huvud). Man skriver ren text; `letter.ts` i samma mapp gör den formaterade versionen (rubriker och länkar), och mejlet innehåller båda. Mottagare är de som har betald avgift för säsongen (eller, för en förnyelsepåminnelse som väljs i brevformuläret, för förra säsongen; knappen ”Påminnelse om förnyelse” föreslår text och mottagare, och funktionen tar emot `season` med bara de två värdena), har sagt ja till brev, inte avregistrerat sig och har en adress; funktionen kontrollerar det igen och tar högst 40 per anrop (sidan skickar i omgångar). Ingen databasändring behövs. Funktionen är driftsatt (version 2 den 2026-12-15, med `season`). Knappen ”Kopiera e-postadresserna” finns kvar som reserv (gemensam BCC, utan personlig länk).

- Domänen måste vara verifierad i Resend.
- `RESEND_API_KEY` ligger som hemlighet för edge-funktioner i Supabase (valfritt även `MAIL_FROM`, `REPLY_TO` och `SITE_URL`).
- Edge-funktionerna (`send-member-confirmation`, `send-member-letter`) driftsätts separat. En push till `main` uppdaterar dem inte.

### Logg över administratörerna

Tabellen `admin_log` (`add_admin_log.sql`) visas på fliken Logg. Databasen skriver den själv med triggers på resor, möten, medlemmar, anmälningar och bokningar, så en ändring via sajten kan inte hoppa över loggen. Brev och bekräftelser loggas av edge-funktionerna genom `log_admin_action()`, med den inloggades egen behörighet. Hämtade listor (CSV och e-postadresser) rapporteras från webbläsaren och är därför mindre säkra.

Ingen kan ändra eller ta bort rader via sajten. Ändringar direkt i Supabase loggas inte, och den som har åtkomst dit kan ändra loggen. Medlemmar och resenärer nämns aldrig med namn, bara med radens id. Ett skickat nyhetsbrev sparas med ämne och text. Loggen raderas efter ett år (`delete-old-admin-log`, 04:00 UTC); ändras tiden måste även texten på `/integritet` ändras.

## Publicering (GitHub Pages + Cloudflare)

Push till `main` bygger och publicerar. Inställningarna, om de behöver sättas upp igen:

1. GitHub: *Settings → Pages → Source: GitHub Actions*. Custom domain: `almtunasupporter.se` (filen `public/CNAME` sätter den också).
2. Cloudflare DNS:
   - Fyra `A`-records för `@`: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `CNAME` för `www` → `almsupfor.github.io`
   - Låt dem vara *DNS only* tills GitHub utfärdat certifikat, aktivera därefter *Enforce HTTPS* i GitHub. Proxy går att slå på efteråt med SSL-läget *Full*.

## Riktlinjer

- **Inget påhittat.** Saknade fakta lämnas öppna eller märks som preliminära.
- Sajten säger **Herrlaget, U20 och U18**.
- Sidan ska inte se ut som klubbens officiella, och den ska klara sig med så lite manuellt underhåll som möjligt.
- Sajtens texter skrivs på svenska, commit-meddelanden och kodkommentarer på engelska.

Mer om produkt och design finns i `PRODUCT.md` och `DESIGN.md`. Projektkunskap för Claude Code finns i `.claude/skills/`.
