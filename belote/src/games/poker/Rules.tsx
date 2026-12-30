// ── Les règles du poker, telles que ce serveur les applique ──────────────────
// Texas hold'em en tournoi. Ce qui varie d'une table à l'autre — la structure
// de blindes, les tapis — est écrit noir sur blanc, et les pots annexes ont
// droit à leur exemple : c'est le point qui fait les disputes.

export default function Rules() {
  return (
    <div className="rules">
      <p className="hint">
        Texas hold'em, de deux à huit joueurs, en <strong>tournoi</strong> :
        chacun part avec le même tapis, les blindes montent, et l'on joue jusqu'à
        ce qu'il ne reste qu'un joueur avec des jetons.
      </p>

      <h3>Une main</h3>
      <p>
        Deux cartes fermées à chacun. Les deux joueurs à gauche du bouton posent
        la petite et la grosse blinde. Puis quatre tours d'enchères, entrecoupés
        des cartes communes :
      </p>
      <table className="rules-table">
        <tbody>
          <tr><th>Préflop</th><td>rien au milieu</td></tr>
          <tr><th>Flop</th><td>trois cartes</td></tr>
          <tr><th>Turn</th><td>une quatrième</td></tr>
          <tr><th>River</th><td>une cinquième</td></tr>
        </tbody>
      </table>
      <p>
        À l'abattage, chacun fait sa <strong>meilleure main de cinq cartes</strong>
        parmi ses deux fermées et les cinq du milieu.
      </p>
      <p className="hint">
        En tête-à-tête, le bouton est petite blinde et parle le premier avant le
        flop. C'est la règle qui surprend le plus.
      </p>

      <h3>Parler</h3>
      <ul>
        <li><strong>Se coucher</strong> : on jette sa main, on ne peut plus rien gagner.</li>
        <li><strong>Parole</strong> : ne rien miser. Possible seulement s'il n'y a rien à suivre.</li>
        <li><strong>Suivre</strong> : payer ce qu'il faut pour rester.</li>
        <li>
          <strong>Relancer</strong> : monter la mise. Au minimum d'autant que la
          relance précédente — on ne relance pas de trois jetons.
        </li>
        <li>
          <strong>Tapis</strong> : tout ce qu'on a. Toujours permis, même en
          dessous de la relance minimum ; mais un tapis trop court ne rouvre pas
          les enchères.
        </li>
      </ul>

      <h3>La hiérarchie des mains</h3>
      <table className="rules-table">
        <tbody>
          <tr><th>Quinte flush</th><td>cinq cartes qui se suivent, même couleur</td></tr>
          <tr><th>Carré</th><td>quatre fois la même hauteur</td></tr>
          <tr><th>Full</th><td>un brelan et une paire</td></tr>
          <tr><th>Couleur</th><td>cinq cartes de la même couleur</td></tr>
          <tr><th>Quinte</th><td>cinq cartes qui se suivent</td></tr>
          <tr><th>Brelan</th><td>trois fois la même hauteur</td></tr>
          <tr><th>Deux paires</th><td /></tr>
          <tr><th>Paire</th><td /></tr>
          <tr><th>Hauteur</th><td>rien de tout ça</td></tr>
        </tbody>
      </table>
      <p className="hint">
        L'as est la carte la plus forte, sauf dans la quinte A-2-3-4-5, la plus
        basse de toutes — c'est le seul endroit du jeu où il vaut un.
      </p>

      <h3>Les pots annexes</h3>
      <p>
        Un joueur qui fait tapis pour moins que les autres ne peut gagner que ce
        que chacun a mis <strong>à hauteur de sa propre mise</strong>. Le reste
        forme un pot annexe qu'il ne peut pas toucher.
      </p>
      <p>
        Trois joueurs à 50, 200 et 200 font donc un <strong>pot principal de
        150</strong>, disputé par les trois, et un <strong>pot annexe de
        300</strong>, disputé par les deux gros tapis seulement.
      </p>
      <p className="hint">
        Les jetons d'un joueur qui s'est couché restent au pot, mais lui n'y
        prétend plus : c'est exactement ce que veut dire se coucher après avoir
        misé.
      </p>

      <h3>Le tournoi</h3>
      <p>
        Les blindes montent d'un cran toutes les quelques mains — le réglage est
        dans le salon. Sans elles, une table de prudents ne finirait jamais. Le
        bouton tourne à chaque main, en sautant les joueurs éliminés.
      </p>
      <p>
        Un joueur sans jetons est <strong>éliminé</strong> : il garde sa chaise et
        son nom, mais ne reçoit plus de cartes. Le dernier debout gagne.
      </p>
    </div>
  );
}
