# belote-api

Serveur de jeu pour la belote classique française à 4 joueurs.

Express + socket.io. L'état vit en RAM pour les parties actives et est persisté
en SQLite ; les parties en pause quittent la RAM et sont rehydratées à la demande.

```bash
npm install --ignore-scripts   # l'hôte n'a pas make : better-sqlite3 se compile dans l'image
npm run selfcheck              # moteur de règles : ~1,2 M d'assertions
npm run dev
```

## Règles appliquées

Belote **classique** : carte retournée au talon, premier tour prendre-ou-passer
sur la couleur retournée, second tour annonce d'une autre couleur, huit passes
consécutives entraînent une redonne par le joueur suivant. Ni coinche ni contrée.

Ordres et valeurs (`src/game/cards.ts`) :

| | ordre croissant | valeurs |
|---|---|---|
| couleur simple | 7 8 9 V D R 10 A | A 11 · 10 10 · R 4 · D 3 · V 2 |
| atout | 7 8 D R 10 A 9 V | V 20 · 9 14 · A 11 · 10 10 · R 4 · D 3 |

Totaux, à ne pas confondre :

| | |
|---|---|
| points de cartes (3 × 30 + 62) | **152** |
| + dix de der — 10 points à l'équipe qui remporte le **dernier pli** | **162** |
| + belote/rebelote, si un joueur détient R **et** D d'atout | **182** |

Le total d'une donne **sans belote est donc 162**. Les 182 points ne sont
atteints que lorsqu'une belote est en jeu, et elle ne l'est pas à toutes les
donnes : il faut que le Roi et la Dame d'atout soient dans la même main.

### Variantes retenues

Deux règles varient d'une région à l'autre. Celles en vigueur ici ont été
choisies explicitement ; les inverser se fait dans `legalMoves()`.

- **Atout demandé : on monte toujours**, y compris sur son propre partenaire.
  La seule échappatoire est de ne détenir que des atouts plus faibles, auquel
  cas n'importe lequel convient. La dispense ci-dessous ne s'applique **pas**
  ici : elle excuse la *coupe*, jamais la montée à l'atout demandé.
- **Partenaire maître et couleur imposée qu'on ne possède pas : pas d'obligation
  de couper.** On ne coupe pas au-dessus de son partenaire ; la défausse est
  libre, atout compris.
- **Sous-coupe obligatoire.** Si on ne peut pas fournir, qu'un adversaire est
  maître et qu'on ne détient que des atouts plus petits, il faut quand même en
  poser un.

### Points limites

- **Fournir prime sur couper.** Détenir la couleur demandée oblige à la fournir,
  même si un adversaire a déjà coupé. L'ordre des branches de `legalMoves()`
  n'est donc pas négociable.
- **La belote est acquise dès la prise**, calculée depuis les mains initiales
  (`beloteHolder`). L'annonce n'est qu'un événement visuel : un joueur ne peut
  pas perdre ses 20 points en oubliant de dire « belote ».
- **La belote ne dispense d'aucune obligation.** Si le Roi d'atout est le seul
  coup légal, il se joue ; les 20 points restent acquis.
- **Contrat rempli = strictement supérieur**, jamais « ≥ 82 ».
- **Litige = égalité exacte** entre les deux totaux, et non « 81-81 » : avec une
  belote, un camp peut atteindre 61 + 20 = 81. Les pots **s'accumulent** sur
  plusieurs donnes.
- **Litige et belote du preneur** : en cas d'égalité, le preneur ne marque rien
  et son total *belote comprise* part au pot, récupéré par le vainqueur de la
  donne suivante. La belote n'est donc jamais perdue, mais elle n'est pas
  toujours marquée immédiatement.
- **Un pot de litige non réclamé à la fin du match est perdu.**
- **Capot** vérifié sur le nombre de plis (8), pas sur les points. La défense
  peut capoter le preneur, auquel cas le contrat est chuté par définition.

## Moteur

`src/game/cards.ts`, `rules.ts` et `scoring.ts` sont **purs** : aucun import de
`rooms`, de socket ou de `Date.now()`. Ils sont réutilisés tels quels par le bot
et vérifiés isolément par `src/dev/selfcheck.ts`, qui enchaîne :

1. des cas dirigés sur chaque branche de `legalMoves()` ;
2. un balayage **exhaustif** de `scoreDeal()` — 32 rotations du paquet × 256
   répartitions de plis × 3 détenteurs de belote — couvrant les quatre issues ;
3. le report du pot de litige sur plusieurs donnes ;
4. 10 000 donnes aléatoires jouées intégralement en coups légaux.

Une note sur le balayage : grouper le paquet par blocs de couleur rend toutes
les sommes de plis paires, ce qui met l'égalité hors d'atteinte (162 ne se
partage à égalité qu'en 81/81, et 81 est impair). Les rotations mélangent les as
et les dames — les seules cartes de valeur impaire — entre les plis.

## Bot

Pas d'arbre de recherche : des heuristiques par-dessus un modèle de ce que la
table sait. Les signatures sont le garde-fou anti-triche — `deriveKnowledge()`
reçoit la main du siège qui demande et le registre public, rien d'autre, et
toutes les valeurs qu'il rend sont calculables par un humain attentif.

### Connaissance publique (`src/game/knowledge.ts`)

Deux couches, et la distinction entre les deux fait le jeu du bot.

**Les preuves.** Ce que les règles rendent certain : ne pas fournir prouve une
coupe ; **se défausser plutôt que de couper le pli d'un adversaire prouve qu'on
n'a plus d'atout du tout** ; la carte retournée est publiquement dans la main du
preneur tant qu'elle n'est pas jouée.

Le plafond d'atout suit exactement la frontière des deux variantes de la maison,
et l'inverser dans un sens ou dans l'autre fait dire au modèle des choses
fausses :

- **atout demandé → on monte sur tout le monde, partenaire compris.** Poser un
  petit atout sous l'as de son propre partenaire prouve donc qu'on n'a ni valet
  ni neuf. C'est une preuve, pas un indice.
- **coupe → on ne monte jamais sur son partenaire.** Sous-couper *sa* coupe ne
  prouve rien du tout. La dispense n'excuse que la coupe.

Confondre les deux coûtait 155 cartes exclues à tort sur 3 000 donnes, jusqu'à
ce que `knowcheck` le débusque. Les six cas dirigés en tête de ce banc épinglent
la frontière dans les deux sens : le banc aléatoire ne peut attraper qu'une
déduction *fausse*, jamais une déduction *absente*.

**Les probabilités.** Pour chaque carte que personne n'a vue, la chance que
chaque siège la détienne, par ajustement proportionnel itératif sous deux
contraintes : une carte est dans exactement une main, et chaque main contient
exactement le nombre de cartes qui lui reste. L'itération s'arrête sur le résidu
et non sur un compte fixe — six passes laissent une demi-carte d'erreur
précisément dans les positions serrées, celles où le bot s'apprête à parier
dessus.

**L'annonce est une information publique.** Personne ne prend sans valet ni
neuf, donc « il a pris » en dit long sur sa main. Mesuré sur 57 000 prises
(`npm run priorcheck`) :

| carte d'atout | chez le preneur | chez un joueur au hasard |
|---|---|---|
| valet | **74,7 %** | 25 % |
| neuf | **54,8 %** | 25 % |
| as | 39,9 % | 25 % |

Ces rapports entrent comme poids a priori dans l'ajustement : ils infléchissent
la répartition sans jamais écraser une preuve — une carte que les règles ont
exclue reste à zéro quoi qu'en dise l'annonce. Les poids du code sont les
rapports **au carré**, parce que la contrainte de taille des mains ramène le
résultat vers le milieu ; `knowcheck` imprime l'annoncé et l'observé côte à côte,
donc le réglage se revérifie après toute modification des enchères.

Le calibrage est vérifié contre les mains réelles (`npm run knowcheck`) :

| annoncé | observé | cartes |
|---|---|---|
| 26,7 % | 26,7 % | 221 314 |
| 34,0 % | 34,0 % | 1 015 100 |
| 44,5 % | 44,5 % | 110 470 |
| 52,4 % | 52,4 % | 76 593 |
| 64,2 % | 64,6 % | 16 729 |
| *atouts du preneur* | *53,3 % annoncé → 53,2 % observé* | *232 813* |

### Où la probabilité sert, et où elle nuit

Mesuré, pas supposé. La probabilité gagne quand la question porte sur **les
sièges qui peuvent encore nous punir**, et perd quand elle remplace une question
sur **le rang absolu d'une carte** :

- **charger le pli du partenaire** : « personne n'a de carte plus forte » compte
  ma propre main et celle du partenaire contre moi. La vraie question est
  « parmi ceux qui doivent encore jouer, quelqu'un peut-il prendre ? ».
  Passer de la certitude à l'espérance : **+1,4 point par donne**. Le seuil est
  plat entre 0,25 et 0,68 et se dégrade au-dessus de 0,85 — ce qui compte est de
  poser la question au bon ensemble de sièges, pas le réglage.
- **encaisser un maître** : une carte qui n'est pas maîtresse tombera de toute
  façon, l'entamer ne fait que choisir *quand*. Remplacer la preuve par une
  probabilité : **−1,3 point**. Le bot garde `isMaster`.
- **redouter une coupe** : une coupe qui *pourrait* être là n'est pas une raison
  de se retenir. Preuve uniquement.
- **monter prudemment à l'atout** : poser le valet plutôt que l'as parce qu'un
  adversaire pourrait encore avoir le neuf, c'est dépenser vingt points pour en
  assurer onze. **−0,24 point**, et **−0,51** si on durcit la prudence.

### Entamer atout quand le partenaire a pris

Le partenaire a pris, donc le maître d'atout est très probablement à lui : le
modèle met le valet dans la main d'un preneur quatre fois sur cinq. Entamer
atout fait alors tomber le neuf ou l'as adverse **sous** ce maître, au lieu de
le laisser couper un de nos plis plus tard.

Trois gardes, et elles comptent plus que l'idée :

1. le maître d'atout doit vraiment être au partenaire (p ≥ 0,6) ;
2. le partenaire doit **encore dominer après** ce pli (≥ 25 points d'atout
   espérés) : le valet mange le neuf, encore faut-il l'as derrière, sinon on a
   seulement vidé son valet ;
3. il doit rester un gros atout à extraire chez un adversaire (≥ 8 points).

Entamer atout **seulement parce que** le partenaire a pris coûte **−0,12 point
par donne** : ça vide nos propres atouts, et comme tout le monde monte à l'atout
demandé — **partenaire compris**, règle de la maison — on force aussi le
partenaire à dépenser un gros atout sur un pli qu'on a ouvert pour rien.

**La carte entamée est la plus petite qui interdit encore le 8**, c'est-à-dire la
dame, à défaut le roi ; faute de mieux, notre plus petit atout. Un 7 invite le 8
et n'extrait rien ; la dame l'interdit, donc ce qui remonte est un vrai atout.

Ce choix est **mesuré perdant sur la donne et gagnant sur le pli**, ce qui vaut
d'être noté quelque part. `npm run feedprobe` rejoue le même pli deux fois, une
fois entamé petit, une fois entamé fort :

| entame | gros atout adverse tombé | pli pour nous | points du pli |
|---|---|---|---|
| plus petit atout | 71,8 % | 60,5 % | 13,94 |
| dame ou roi | **75,1 %** | **62,7 %** | **16,82** |

Trois points de plus sur le pli — et **−1,8 point sur la donne** à chaque
déclenchement (−0,034 par donne au total, ± 0,011). La dame payée valait plus
tard que ce qu'elle rapporte tout de suite : sous la montée obligatoire,
l'escalade sort les gros atouts de toute façon, alors payer plus cher n'achète
rien de durable. Le choix est assumé — il rend le bot lisible pour un partenaire
humain — et il tient dans une ligne de `feedThePartner()`.

### Conventions de signal

Un seul appel, et il est explicite : **une carte sans valeur jetée dans une
couleur neuve alors que notre camp tient déjà le pli**. Cette défausse est
gratuite — le partenaire pouvait jeter n'importe quoi, la couleur qu'il choisit
est celle où il a de quoi faire. Entamer une couleur simple compte aussi comme
un appel, plus faible. Le bot **émet** la même convention, donc deux bots et un
humain qui la joue se comprennent.

Le symétrique n'existe pas : une carte jetée pendant que **l'adversaire** tient
le pli ne dit presque rien. Un joueur qui détient l'as et le 7 d'une couleur
jette le 7 et garde l'as. En faire une « couleur poubelle » était une déduction
binaire sur un indice faible — retirée, mesurée à −0,1 point. Qui détient quoi
dans cette couleur est une question pour le modèle, pas pour une convention.

L'appel est répondu par le maître si on le détient, sinon **par une petite** ;
entamer par la plus forte coûte 0,15 point. Et **encaisser un maître passe avant
répondre** : l'appel se conserve, l'as non (0,23 point).

### Règles de jeu

- **Ne jamais entamer un 10 ou un as dont on n'est pas maître** : le 10 tombe
  sous l'as, le roi sous l'as ou sous la coupe, et rien ne dit que le partenaire
  prendra. Faute de maître à encaisser, on entame petit dans la couleur la plus
  courte, celle qui deviendra une coupe le plus vite.
- **Prendre à la couleur est gratuit** : ça prive l'adversaire d'un pli et rend
  la main, donc on le fait toujours. **Couper se paie** : cet atout vaut un pli
  plus tard, il faut donc que le pot en vaille la peine (≥ 10 points, ou le
  dernier pli pour le dix de der).
- Si la seule défausse disponible coûte 10 points alors qu'un atout sans valeur
  dort en main, c'est l'atout qui paie.

### Bancs d'essai

```bash
npm run knowcheck    # sûreté, cohérence et calibrage du modèle de croyance
npm run priorcheck   # ce que « il a pris » prouve de la main du preneur
npm run botplay      # auto-affrontement : taux de contrats + détecteurs d'absurdité
npm run botversus    # duel contre le bot précédent, figé dans src/dev/bot-v1.ts
npm run feedprobe    # le même pli rejoué entamé petit puis fort
```

`BOT_TIEBREAK=first` fige le choix aléatoire entre coups équivalents, et
`DUMP=fichier` écrit le résultat donne par donne. Deux configurations qui ne
diffèrent que par une décision jouent alors **tous les autres plis à
l'identique** : la comparaison appariée des deux fichiers descend à ± 0,01 point
au lieu de ± 0,15, et permet enfin de trancher entre deux variantes proches.
Sans ça, une différence réelle de 0,04 point est indiscernable du bruit — et on
conclut de travers, ce qui m'est arrivé.

`knowcheck` est juge : il connaît les vraies mains et vérifie qu'une probabilité
de 0 est toujours une preuve. **Une carte exclue à tort est le bug grave** — le
bot jouerait sur une certitude fausse.

`botplay` compte les coups qu'un humain trouverait cassés (as jeté sous un
adversaire maître, valet d'atout gaspillé, appel ignoré, 10 chargé devant une
coupe…). **Ces neuf compteurs doivent rester à zéro.**

`botversus` rejoue **chaque donne deux fois, sièges échangés** : la chance des
cartes est identique dans les deux miroirs et s'annule, ce qui divise l'écart-type
par quinze. Sans cet appariement, l'intervalle de confiance (± 1,2 point) est
plus large que tout ce qu'on cherche à mesurer, et n'importe quelle modification
semble bonne. Version actuelle contre `bot-v1` sur 56 000 donnes :

| | |
|---|---|
| écart aux points | **+3,67** par donne (± 0,12 à 95 %) |
| contrats remplis | **84,0 %** contre 80,8 % |

## Salon vocal

Chaque salon de belote a son salon vocal. On y entre explicitement, et **ce qui
s'y dit ne passe jamais par ce serveur** : le média est un maillage WebRTC pair à
pair (quatre joueurs au plus, donc trois connexions chacun), chiffré de bout en
bout en DTLS-SRTP. Le serveur ne fait que deux choses — tenir la liste des
membres, et relayer la signalisation entre deux membres du **même** salon.

### La garantie, et où elle est écrite

« Réservé aux membres du salon » ne tient pas à une case cochée dans l'interface,
mais à trois faits :

1. `joinVoice` refuse quiconque n'a pas de siège à cette table ;
2. `signalTarget` (`src/rooms.ts`) résout un `voiceId` **uniquement dans la Map
   de ce salon** — un identifiant récolté ailleurs, ou par un joueur assis qui
   n'est pas entré dans le vocal, ne relaie nulle part ;
3. le roster voyage **à l'intérieur de `room:state`**, dont `emitRoom` ne sert
   que les joueurs tenant un siège dans ce salon. Ce filtre existait déjà : on
   n'a pas créé une deuxième frontière à garder en phase avec la première.

Deux navigateurs ne peuvent donc s'entendre que si ce serveur les a présentés
l'un à l'autre. Un joueur qui n'entre pas dans le vocal n'ouvre **aucune**
connexion pair à pair — c'est vérifiable dans `chrome://webrtc-internals`.

Sur le fil, un membre est un `voiceId` opaque, jamais un `playerId`. Un `voiceId`
identifie une **session de voix**, pas une personne : un rechargement ou un
changement d'onglet en fait naître un nouveau, et l'ancien disparaît du roster
avec sa connexion. Garder le même identifiant évitait un clignotement, mais
laissait une offre du nouvel onglet atterrir sur une connexion que les autres
s'apprêtaient à fermer — les deux bouts finissaient avec une session parfaitement
négociée et jamais établie.

### Événements

| événement | sens | effet |
|---|---|---|
| `voice:join` | → | entre, ack `{ voiceId, iceServers }`, diffuse `room:state` |
| `voice:leave` | → | sort |
| `voice:mic` | → | état du micro, **cosmétique** : la coupure est faite dans le navigateur, ne jamais s'y fier |
| `voice:signal` | ↔ | relais offre / réponse / candidat ICE, vers **un seul socket** |
| `voice:revoked` | ← | un autre onglet a repris le micro |

Le micro appartient à **un** onglet. Un second onglet le reprend plutôt que d'en
ouvrir un deuxième, et l'ancien est prévenu — deux fenêtres qui captent le même
micro, c'est une boucle immédiate.

### Serveurs ICE

Ils sont renvoyés par le serveur dans l'ack de `voice:join`, pas compilés dans le
front. Livré en STUN seul, ce qui suffit dans la grande majorité des cas
domestiques mais échoue derrière un NAT symétrique — ce que font les opérateurs
mobiles français. Ajouter un relais TURN se fera alors avec `TURN_URLS` et
`TURN_SECRET` (identifiants HMAC éphémères, convention REST de coturn) : deux
variables d'environnement et un redémarrage, sans rebuild du front ni changement
de protocole.

**Si coturn est déployé un jour**, le point à ne pas rater est le bloc
`denied-peer-ip` couvrant 10/8, 172.16/12, 192.168/16, 127/8 et 169.254/16 :
sans lui, ce relais est un proxy ouvert vers tout le réseau local.

### Vérification

```bash
npm run voicecheck   # appartenance, autorisation de relais, projection sur le fil
```

Trente-neuf vérifications sans réseau, dont les deux qui comptent : un `voiceId`
d'un autre salon ne résout vers personne, et le roster ne contient ni `playerId`
ni `socketId`. Le reste — le maillage lui-même, la continuité au lancement de la
partie — se teste dans deux vrais navigateurs, avec Chromium lancé en
`--use-fake-device-for-media-stream`.
