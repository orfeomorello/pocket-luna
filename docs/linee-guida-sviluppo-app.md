# Linee guida vincolanti per lo sviluppo di app

Questo documento definisce le **regole di base** che ogni app sviluppata secondo queste linee guida deve rispettare.
È pensato per essere usato come **checklist vincolante** sia dallo sviluppatore sia da agenti LLM che assistono il processo.

**Obiettivo generale**: costruire software libero, rispettoso dell'utente, che non crei obblighi burocratici o fiscali allo sviluppatore in Italia e nell'UE.

---

## Regole vincolanti (hard rules)

Se una proposta di funzionalità viola anche una sola di queste regole, **viene scartata** o richiede un'esplicita approvazione dello sviluppatore con motivazione scritta.

### 1. L'utente è l'unico padrone dei suoi dati
Nessun dato viene mai inviato a un server, all'assistente o a terze parti.
L'app non ha accesso ai dati dell'utente oltre a ciò che gira localmente sul suo dispositivo/browser.

### 2. Solo local storage
I dati vengono salvati esclusivamente in `localStorage` o `IndexedDB` del browser.
Nessun database backend, nessun account, nessun login.

### 3. Export completo e leggibile
L'utente deve poter esportare **tutti** i suoi dati in un formato standard e aperto. JSON è il formato preferito; CSV opzionale come alternativa.
Il file di export deve essere umano-leggibile e completo, rappresentare lo stato intero dell'app per quell'utente.

### 4. Import / restore
L'utente deve poter ricaricare un file di export precedente e ripristinare lo stato dell'app (backup, migrazione tra dispositivi).

### 5. Nessun analytics e nessun tracking
Zero Google Analytics, zero pixel, zero log di utilizzo, zero cookie di terze parti, zero SDK di terze parti.
Nessuna raccolta di dati, anche "anonimi" o "aggregati".

### 6. Trasparenza e semplicità del codice
Codice leggibile, dipendenze ridotte al minimo e comunque sempre verificabili, hosting statico (vedi regola 9).
Nessuna dipendenza "opaca" o closed-source incorporata.

### 7. Hosting che non inizza script/cookie
L'app viene pubblicata su un hosting statico che **non inietta script, banner pubblicitari, cookie o tracker propri**.
Lista di riferimento (da valutare caso per caso):
- GitHub Pages
- Netlify
- Cloudflare Pages
- Codeberg Pages
- sourcehut pages
- equivalenti con analoga politica no-injection

L'hosting scelto deve comunque esporre un **certificato TLS valido e gestito** (Let's Encrypt o equivalente). HTTPS è obbligatorio.

### 8. Zero adempimenti burocratici e fiscali
L'app è sviluppata **per hobby, senza scopo di lucro e senza monetizzazione**.
Di conseguenza:
- **Nessuna partita IVA** richiesta per la pubblicazione o distribuzione.
- **Nessun trattamento di dati personali** da parte dello sviluppatore (visto che i dati restano locali).
- **Nessuna responsabilità da moderazione** di contenuti o chat (non ci sono interazioni tra utenti).
- Eventuali future necessità di monetizzazione sono **trattate come capitolo a parte** e richiedono una revisione esplicita di questo documento. La linea base resta: zero burocrazia.

### 9. Documento generico, nessun riferimento ad app specifiche
Questo file di linee guida è **intenzionalmente generico** e si applica a qualsiasi app vi si attenga.
Il **nome dell'app**, i loghi, i marchi e i contenuti inclusi vengono decisi **durante la fase di sviluppo o prima della pubblicazione**, quando il prodotto è sufficientemente definito da meritare un'identità.
Prima della pubblicazione si effettua una verifica di disponibilità del nome (UIBM, EUIPO, motori di ricerca, social) per evitare conflitti con marchi altrui.

---

## Raccomandazioni (best practice, non vincolanti)

Queste pratiche sono **fortemente consigliate** ma non bloccanti. Se un progetto non le adotta, deve avere una motivazione esplicita.

### R1. Funzionamento offline-first (PWA con Service Worker)
Dopo il primo caricamento, l'app dovrebbe funzionare anche senza connessione. Implementare come PWA con Service Worker è la strada preferita.
Lo stesso bundle PWA, se opportunamente confezionato, può essere convertito in app Android (Trusted Web Activity, Capacitor, Cordova o equivalenti).

### R2. Schema version per export/import
Ogni export dovrebbe contenere un campo `schemaVersion`. In questo modo:
- export vecchi restano importabili dopo upgrade,
- l'utente può capire se il backup è ancora valido,
- le migrazioni di schema sono documentabili.

### R3. Hardening di sicurezza
- **HTTPS** obbligatorio.
- **Content Security Policy (CSP)** restrittiva: `default-src 'self'`, no `'unsafe-inline'`, no `'unsafe-eval'`.
- **Subresource Integrity (SRI)** su qualsiasi risorsa remota (oggi non ce ne sono, ma la regola vale in prospettiva).
- **Service Worker** configurato per non bloccare il rilascio di nuove versioni.

### R4. Audit delle dipendenze
Nessun `npm install` cieco. Prima di aggiungere una dipendenza:
- ispezione del `package-lock.json`,
- verifica che non abbia `postinstall` script, telemetry, o download remoto a runtime,
- preferenza per librerie zero-dipendenza o vendorate direttamente nel progetto.

### R5. Accessibility (WCAG 2.1 AA)
L'app dovrebbe essere accessibile. Anche se l'**EU Accessibility Act** (Dir. UE 2019/882) probabilmente non si applica per microimprese/hobby, rispettare WCAG 2.1 AA è una buona pratica e allarga l'audience.

### R6. Conformità EU AI Act (Reg. UE 2024/1689)
Se in qualunque momento il progetto integra funzionalità di AI generativa (LLM, generazione immagini, ecc.):
- nessun dato dell'utente viene inviato ad API AI remote,
- oppure, se l'invio è necessario, va documentato esplicitamente e valutato alla luce dell'EU AI Act (trasparenza, classificazione del rischio, documentazione tecnica).
Questa valutazione viene fatta **durante lo sviluppo o a fine progetto**, non ora.

### R7. Disclaimer d'uso
L'app deve includere un disclaimer chiaro:
- fornita "as-is", senza garanzie,
- l'utente è responsabile dell'uso che ne fa,
- se l'app tocca ambiti specifici (salute, fisco, legale, finanza), dichiarare esplicitamente che **non sostituisce consulenza professionale**.

### R8. Gestione contributi (DCO/CLA)
Se il progetto accetta PR esterne:
- preferire **DCO (Developer Certificate of Origin)** sign-off, oppure
- **CLA (Contributor License Agreement)** per progetti più strutturati.
Questo chiarisce la catena di proprietà intellettuale dei contributi.

### R9. Update trasparenti
- Versioning semantico (SemVer).
- Changelog pubblico (anche solo un `CHANGELOG.md`).
- L'utente viene informato di update critici al primo avvio della nuova versione.

### R10. Internazionalizzazione
Il documento è bilingue (IT/EN) per permettere a contributor internazionali di partecipare.
L'app stessa, se pubblicata, dovrebbe essere localizzata almeno in IT e EN.

---

## Decisioni rimandate

Questi punti **non sono ancora decisi** e verranno affrontati nelle fasi indicate.

### Licenza del software
La licenza verrà scelta **a fine sviluppo**, in base al tipo di asset rilasciati e al modello di distribuzione previsto.

Logica di massima (da affinare):
- il **codice** potrebbe essere rilasciato sotto una licenza permissiva (es. MIT, Apache 2.0) per favorire la diffusione e il riuso,
- gli **asset binari pesanti** (audio, video, grafiche, modelli 3D) potrebbero essere distribuiti **a parte, dopo l'installazione**, scaricati a runtime o come bundle separato, per non vincolare la licenza del codice a quella degli asset (alcune licenze creative commons, royalty-free o simili hanno clausole che mal si sposano con il copyleft),
- se il progetto ha una forte componente di asset originali, valutare licenze specifiche (CC BY-SA, CC BY-NC, CC0) o doppie licenze.

La scelta finale viene documentata in `LICENSE` e, se necessario, in `LICENSES.md` per asset di terze parti.

### Modello di monetizzazione
**Non monetizzata** nella linea base. Se in futuro emergesse la necessità (donazioni, sponsorizzazioni, versione premium, servizi accessori):
- verrà trattata come **capitolo a parte** di questo documento,
- richiederà una revisione esplicita delle regole 5, 7 e 8,
- richiederà il supporto di un commercialista per il regime fiscale corretto.

### Nome dell'app, loghi, marchi
Decisi durante la fase di sviluppo o prima della pubblicazione, dopo che il prodotto è sufficientemente definito.
Il nome non deve:
- essere già registrato come marchio (UIBM per IT, EUIPO per UE, USPTO per export USA),
- violare nomi di prodotti noti nello stesso dominio,
- essere confondibile con prodotti esistenti.

### Conformità EU AI Act
Da valutare **durante o a fine sviluppo**, solo se il progetto integra effettivamente componenti AI.

---

## Perché queste regole (background giuridico)

Questa sezione è di **riferimento**, non vincolante. Aiuta a capire il *perché* delle regole e a rispondere a eventuali richieste di eccezione.

### GDPR (Reg. UE 2016/679)
Il GDPR si applica **solo** quando qualcuno "tratta" dati personali. Se l'app non invia mai dati a un server, non ha account, non usa analytics, tiene tutto nel browser dell'utente, allora lo sviluppatore **non tratta dati personali**. Di conseguenza non servono: base giuridica, informativa pesante, registro dei trattamenti, DPIA, DPO. Il rischio di sanzioni del Garante Privacy scende quasi a zero.

### Principio di "controllo dell'interessato" (art. 15-20 GDPR)
Rendere i dati **esportabili e ricaricabili** non è una cortesia: è il modo più concreto di rispettare i diritti di accesso, portabilità e cancellazione **senza** dover gestire richieste formali utente per utente.

### Direttiva ePrivacy e cookie
Qualsiasi analytics, tracking o cookie non essenziale richiede consenso. Eliminandoli del tutto si evitano: banner cookie, gestione del consenso, possibili contestazioni.

### Responsabilità civile e penale
App con chat, incontri, contenuti generati dagli utenti o moderazione espongono a rischi seri (diffamazione, contenuti illeciti, minori, ecc.). Un'app 100% locale e senza interazione tra utenti elimina quasi completamente queste responsabilità.

### Aspetti burocratici e fiscali italiani
- Se non tratti dati e non hai scopo commerciale, **non serve aprire partita IVA** solo per l'app.
- Eviti costi di avvocati per privacy policy, termini di servizio e contratti.
- Eviti obblighi di nomina di responsabili del trattamento e relative scartoffie.

### Fiducia e sostenibilità nel tempo
In Italia e in Europa gli utenti sono sempre più sensibili alla privacy. Un'app che dichiara chiaramente "i tuoi dati restano solo sul tuo dispositivo e puoi esportarli quando vuoi" genera più fiducia e meno abbandoni rispetto a soluzioni che chiedono account e sincronizzazione cloud.

---

## Applicazione e revisione

- Ogni proposta di nuova funzionalità o modifica al codice deve essere valutata rispetto alle **9 regole vincolanti**.
- Le **raccomandazioni** vanno applicate salvo motivazione esplicita.
- Eventuali eccezioni alle regole vincolanti richiedono **approvazione esplicita dello sviluppatore** con motivazione scritta. Senza approvazione, l'eccezione non è ammessa.
- Questo documento viene aggiornato ogni volta che cambiano le condizioni esterne (nuove normative, nuove funzionalità che richiedono revisione) o quando si affronta uno dei punti rimandati (licenza, monetizzazione, AI, identità del prodotto).
