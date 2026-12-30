// ── Les règles, telles que ce serveur les applique ───────────────────────────
// Écrites en JSX plutôt que servies par le serveur ou stockées en Markdown. La
// prose est ce que le client rend, pas ce que le serveur valide : le serveur
// possède les sièges, le schéma des réglages et les défauts ; la page de règles
// n'est qu'un rendu, et elle peut donc montrer une vraie carte au milieu d'une
// phrase sans qu'aucune dépendance n'entre dans le projet.
//
// Le contenu suit belote-api/README.md, section « Règles appliquées ». Deux
// variantes régionales y sont tranchées explicitement ; elles sont reprises ici
// mot pour mot, parce que c'est exactement ce qu'un joueur vient vérifier.

export default function Rules() {
  return (
    <div className="rules">
      <p className="hint">
        Belote classique à quatre, en deux équipes : les sièges qui se font face
        jouent ensemble. Ni coinche ni contrée — pour ça, il y a la coinche.
      </p>

      <h3>La donne</h3>
      <p>
        Cinq cartes à chacun, trois puis deux, et une carte retournée sur le
        talon. Au premier tour chacun peut <strong>prendre à cette couleur</strong> ou
        passer ; au second, annoncer une autre couleur. Huit passes de suite et la
        main est jetée : le joueur suivant redonne.
      </p>
      <p>
        Le preneur ramasse la carte retournée et deux autres, les trois autres
        joueurs reçoivent trois cartes. Tout le monde en a huit.
      </p>

      <h3>Ordre et valeur des cartes</h3>
      <table className="rules-table">
        <thead>
          <tr><th /><th>ordre croissant</th><th>valeurs</th></tr>
        </thead>
        <tbody>
          <tr>
            <th>couleur simple</th>
            <td>7 8 9 V D R 10 A</td>
            <td>A 11 · 10 10 · R 4 · D 3 · V 2</td>
          </tr>
          <tr>
            <th>atout</th>
            <td>7 8 D R 10 A 9 V</td>
            <td>V 20 · 9 14 · A 11 · 10 10 · R 4 · D 3</td>
          </tr>
        </tbody>
      </table>
      <p className="hint">
        À l'atout, le valet et le neuf passent devant l'as : c'est la première
        chose à retenir, et la dernière qu'on oublie.
      </p>

      <h3>Ce qu'on est obligé de jouer</h3>
      <ul>
        <li>
          <strong>Fournir prime sur couper.</strong> Si on a la couleur demandée,
          on la fournit — même si un adversaire a déjà coupé.
        </li>
        <li>
          <strong>À l'atout demandé, on monte toujours</strong>, y compris
          au-dessus de son propre partenaire. Sauf à ne détenir que des atouts
          plus faibles : n'importe lequel fait alors l'affaire.
        </li>
        <li>
          <strong>Partenaire maître : pas d'obligation de couper.</strong> Si on
          n'a pas la couleur et que le pli appartient déjà à son partenaire, on
          se défausse librement, atout compris.
        </li>
        <li>
          <strong>Sous-coupe obligatoire.</strong> Sans la couleur, un adversaire
          maître, et rien que des atouts plus petits que le sien : il faut
          quand même en poser un.
        </li>
      </ul>

      <h3>Le compte d'une donne</h3>
      <table className="rules-table">
        <tbody>
          <tr><th>points des cartes</th><td>152</td></tr>
          <tr><th>+ dix de der, au dernier pli</th><td><strong>162</strong></td></tr>
          <tr><th>+ belote / rebelote</th><td>182</td></tr>
        </tbody>
      </table>
      <p>
        <strong>Belote et rebelote</strong> : vingt points au joueur qui détient le
        Roi <em>et</em> la Dame d'atout. Ils sont acquis dès la prise, calculés sur
        la main d'origine — on ne les perd pas en oubliant de les annoncer, et ils
        ne dispensent d'aucune obligation. Si le Roi d'atout est le seul coup
        légal, il se joue.
      </p>
      <p>
        <strong>Contrat rempli</strong> quand le preneur fait strictement plus que
        la défense — jamais « à égalité ». <strong>Capot</strong> : les huit plis,
        compté en plis et non en points ; la défense peut capoter le preneur, et
        le contrat est alors chuté par définition.
      </p>

      <h3>Le litige</h3>
      <p>
        Égalité exacte entre les deux camps : personne ne marque, et les points de
        la donne partent au pot. Le vainqueur de la donne suivante les ramasse.
        Les pots <strong>s'accumulent</strong> tant que personne ne les réclame — et
        un pot encore en jeu à la fin du match est perdu.
      </p>
      <p className="hint">
        Si le preneur avait la belote, ses vingt points partent au pot avec le
        reste : ils ne sont jamais perdus, mais ils ne sont pas toujours marqués
        tout de suite.
      </p>

      <h3>Fin de partie</h3>
      <p>
        La première équipe à atteindre le score cible l'emporte. Si les deux le
        franchissent sur la même donne, la partie continue — il faut se
        départager.
      </p>
    </div>
  );
}
