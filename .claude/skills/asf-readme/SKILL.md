---
name: asf-readme
description: Håller README.md uppdaterad för almtunasupporter.se. Använd före varje commit, och när något ändrats i kommandon, skript, GitHub Actions, sidor eller adminflikar, innehållsfiler, Supabase (migrationer, edge-funktioner, hemligheter), åtkomst eller publicering. Använd även när användaren frågar om README stämmer.
---

# Håll README.md uppdaterad

README riktar sig till en **ny kollaboratör från föreningen**, och förrådet är **publikt**. Uppdatera den i samma ändring som gör den inaktuell.

## När README påverkas

| Ändrat | Avsnitt i README | Kontrollera mot |
|---|---|---|
| Kommandon, Node-version | Kom igång | `package.json`, `deploy.yml` |
| Inloggning, roller, nya tjänster | Åtkomst | `admin.astro`, Supabase |
| Adminflikar, gula remsan | Ändra innehåll → På `/admin` | `admin.astro`, `src/lib/meetings.ts` |
| Filer man redigerar för hand | Ändra innehåll → I koden | `src/data/` |
| Skript, källor, schema för hämtning | Automatisk data | `scripts/`, `.github/workflows/deploy.yml` |
| Ny eller körd migration, edge-funktion, hemlighet, gallring | Databasen | `supabase/`, databasen |
| Domän, hosting, DNS | Publicering | `public/CNAME`, `astro.config.mjs` |

Ändringar i bara utseende, texter på sajten eller automatiskt hämtad data kräver normalt ingen ändring.

## Så här

1. Se vad som ändrats (`git status`, `git diff`, och commits sedan README senast ändrades: `git log -1 --format=%h -- README.md`, sedan `git log <hash>..HEAD --stat`). Bottens datacommits kan hoppas över.
2. Läs berörda filer och rätta bara det som blivit fel eller saknas. Skriv inte om resten.
3. Migrationer: lägg till nya sist i den numrerade listan. Skriv bara att en migration är körd eller en funktion driftsatt om du har kontrollerat det i databasen (läsfrågor). Kan du inte kontrollera det, säg det till användaren.
4. Säg i svaret vad som ändrades i README, eller att den inte påverkades när du blivit ombedd att kontrollera.

## Regler

- Inget påhittat. Det som inte är verifierat utelämnas eller märks.
- Inga lösenord, hemliga nycklar eller personuppgifter.
- Svenska, kort. Detaljer hör hemma i skillarna `asf-web` och `asf-data`; ändra dem också om de blivit fel.
- Commit och push bara när användaren ber om det.
