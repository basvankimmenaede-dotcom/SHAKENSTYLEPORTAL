# Uitrol crewadministratie en automatische uurtariefcontrole

**Belangrijk: pas alleen de SHAKENSTYLE-database aan, nooit MijnOG.**
De twee koppelingen die nu in ChatGPT voor Supabase beschikbaar zijn, zijn van MijnOG.
De nieuwe functie mag pas naar productie na de databasecontrole.

## Volgorde

1. Open de juiste SHAKENSTYLE Supabase-projectomgeving en voer `database/crew_agreed_hourly_rates.sql` uit.
2. Verifieer dat `public.crew_agreed_hourly_rates` bestaat, RLS ingeschakeld is en gewone `anon`/`authenticated`-rollen geen rechtstreekse tabelrechten hebben. Serverbeheer gebruikt uitsluitend `service_role`.
3. Open `/admin/users/crew`: controleer crewnaam, portaaltoegang, loginstatus, factuuradres en contracturen; voer een werkelijk afgesproken **inkoop**-uurtarief (excl. btw) in, met de juiste ingangsdatum.
4. Herverwerk een nog niet gekoppelde PDF met een expliciet uurtarief. Een bestaande, reeds gekoppelde factuur blijft ongewijzigd: gebruik dan **Gegevens aanpassen** bij de factuur om de gefactureerde uurprijs te bevestigen.
5. Test één correcte factuur: gewerkte uren en uurtarief overeen → beoordeling toegestaan.
6. Test één afwijkende factuur: uren kloppen maar uurtarief wijkt af → goedkeuren geblokkeerd en correctie mogelijk.
7. Test ontbreken van de tariefafspraak of onleesbaar uurtarief → goedkeuren geblokkeerd met concrete melding.
8. Test leveranciersfactuur apart: hiervoor mag geen shiftrapport of freela​ncetarief worden geëist.
9. Controleer de twee onafhankelijke goedkeurders en het doorsturen naar de boekhouding met een niet-productief testdocument.
10. Pas daarna GitHub PR mergen naar main en productie-deployment controleren.

## Grenzen

- Tarief is geldig op de **datum van de ingeroosterde dienst**, niet automatisch met terugwerkende kracht.
- Bij één project met diensten tegen verschillende tarieven wordt handmatige controle vereist.
- Uurprijs wordt uit een PDF alleen gebruikt wanneer de regel rekenkundig klopt; anders moet kantoor bevestigen.
- Volledig factuurtotaal, reisvergoeding, projectuitzonderingen en btw-regels zijn nog niet automatisch integraal goedgekeurd.
- Oude facturen worden niet automatisch overschreven.
