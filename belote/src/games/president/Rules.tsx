// ── Les règles du président, telles que ce serveur les applique ──────────────
// Le décompte et l'échange varient beaucoup d'une table à l'autre. Ceux d'ici
// sont écrits noir sur blanc, y compris les deux simplifications assumées.

export default function Rules() {
  return (
    <div className="rules">
      <p className="hint">
        De trois à huit joueurs, chacun pour soi. Tout le paquet de 52 est
        distribué : à certains nombres, quelques joueurs ont une carte de plus.
        Le but est simple — se débarrasser de ses cartes le premier.
      </p>

      <h3>La hiérarchie</h3>
      <p>
        Du plus faible au plus fort : 3 4 5 6 7 8 9 10 V D R A, et le
        <strong> 2 par-dessus tout</strong>. Les couleurs ne servent à rien : seule
        la hauteur compte.
      </p>

      <h3>Poser</h3>
      <p>
        Celui qui entame pose <strong>une à quatre cartes de même hauteur</strong>.
        Chacun ensuite doit poser <strong>le même nombre</strong> de cartes, toutes
        de même hauteur, et <strong>au moins aussi fort</strong> — ou passer.
      </p>
      <p>
        Passer n'élimine pas : on reprend la main au tour suivant. Quand tout le
        monde a passé, la table se vide et le dernier à avoir posé entame la
        combinaison de son choix.
      </p>
      <p>
        <strong>Le dam.</strong> Poser exactement la même hauteur que la
        combinaison précédente — un 9 sur un 9, une paire de dames sur une paire
        de dames — est permis, et <strong>saute le joueur suivant</strong>. C'est
        la seule façon de reprendre la main sans monter, et le seul coup qui vise
        quelqu'un d'autre que soi.
      </p>

      <h3>Les rôles</h3>
      <p>
        L'ordre de sortie donne les rôles de la manche suivante : le premier sorti
        est <strong>Président</strong>, le dernier <strong>Trou du cul</strong>, et
        à partir de quatre joueurs il y a un vice de chaque côté. Entre les deux,
        tout le monde est neutre.
      </p>
      <p className="hint">
        La manche s'arrête dès qu'il ne reste qu'un joueur avec des cartes : ce
        qui lui reste en main est exactement ce qui fait de lui le trou du cul.
      </p>

      <h3>Le tribut</h3>
      <table className="rules-table">
        <tbody>
          <tr>
            <th>Trou du cul → Président</th>
            <td>ses <strong>deux meilleures</strong> cartes</td>
          </tr>
          <tr>
            <th>Président → Trou du cul</th>
            <td>deux cartes, ses plus faibles</td>
          </tr>
          <tr>
            <th>Vice-trou du cul ↔ Vice-président</th>
            <td>une carte chacun, même principe</td>
          </tr>
        </tbody>
      </table>
      <p className="hint">
        Simplification assumée : dans les règles complètes le président
        <em> choisit</em> ce qu'il rend. Ici c'est automatique — il rend ses plus
        mauvaises cartes, ce qu'il ferait de toute façon — pour éviter une phase
        de sélection de plus.
      </p>

      <h3>On ne finit pas sur un 2</h3>
      <p>
        Option activée par défaut : le 2 reprend la main mais ne termine pas la
        manche. La règle se lève d'elle-même s'il ne reste aucun autre coup
        jouable — une main de deux 2 bloquerait sinon la table.
      </p>

      <h3>Les points</h3>
      <p>
        À chaque manche, le premier sorti marque <strong>n − 1</strong> points à
        une table de n, le deuxième n − 2, et ainsi de suite jusqu'au dernier qui
        ne marque rien. Le premier à franchir le score cible l'emporte ; si
        plusieurs le franchissent ensemble, on joue une manche de plus.
      </p>
    </div>
  );
}
