// ── Les règles du tamalou, telles que ce serveur les applique ────────────────
// Un jeu de mémoire où l'on cherche le total le plus BAS. Les valeurs sont donc
// à l'envers de tous les autres jeux du salon, et c'est la première chose à
// dire.

export default function Rules() {
  return (
    <div className="rules">
      <p className="hint">
        De deux à six joueurs. Chacun reçoit <strong>quatre cartes face cachée</strong>,
        posées en carré devant lui. On en regarde deux au début — et on ne les
        reverra plus. Le but : avoir le <strong>total le plus bas</strong>.
      </p>

      <h3>Ce que valent les cartes</h3>
      <table className="rules-table">
        <tbody>
          <tr><th>As à 10</th><td>leur valeur — l'as vaut 1</td></tr>
          <tr><th>Valet, Dame</th><td>10</td></tr>
          <tr><th>Roi <em className="red">rouge</em></th><td><strong>0</strong> — la meilleure carte du jeu</td></tr>
          <tr><th>Roi noir</th><td><strong>15</strong> — la pire</td></tr>
        </tbody>
      </table>

      <h3>Un tour</h3>
      <p>
        On <strong>pioche au talon</strong> ou l'on <strong>prend le dessus de la
        défausse</strong>. Ensuite :
      </p>
      <ul>
        <li>
          soit on <strong>remplace</strong> une de ses quatre cartes par celle-ci,
          et l'ancienne part à la défausse — face visible, donc tout le monde
          apprend ce qu'on avait ;
        </li>
        <li>
          soit on <strong>jette</strong> la carte piochée. Une carte prise à la
          défausse, elle, doit être posée : on l'a réclamée.
        </li>
      </ul>

      <h3>Le tir</h3>
      <p>
        <strong>À son tour, avant de piocher</strong> : si l'on croit avoir la
        même valeur que la carte posée sur la défausse, on peut y poser une
        carte de son propre carré — d'un clic, ou en la faisant glisser sur la
        pile. Réussi ou manqué, le tour continue ensuite normalement.
      </p>
      <ul>
        <li>
          <strong>Juste :</strong> la carte s'en va pour de bon. Il ne vous en
          reste que trois, et trois cartes se comptent plus vite que quatre.
        </li>
        <li>
          <strong>Faux :</strong> tout le monde l'a vue, elle retourne à sa
          place, et le talon vous en ajoute une&nbsp;: vous en avez cinq.
        </li>
      </ul>
      <p>
        Se débarrasser de sa dernière carte met fin à la manche sur-le-champ.
        C'est la règle qui récompense la mémoire plutôt que le calcul : encore
        faut-il être sûr de ce qu'on a — et l'on n'a qu'une tentative par tour,
        celle du moment où l'on a la main.
      </p>

      <h3>Les pouvoirs</h3>
      <p>
        Une carte <strong>piochée au talon puis jetée</strong> libère son pouvoir.
        Une carte prise à la défausse n'en a pas : on l'a vue, c'est déjà
        l'avantage.
      </p>
      <table className="rules-table">
        <tbody>
          <tr><th>7</th><td>regarde une de <em>tes</em> cartes</td></tr>
          <tr><th>Valet</th><td>regarde une carte d'un adversaire</td></tr>
          <tr><th>Dame</th><td>échange une de tes cartes contre une carte adverse, à l'aveugle</td></tr>
          <tr><th>Roi noir</th><td>regarde une carte adverse, <em>puis</em> décide d'échanger ou non</td></tr>
        </tbody>
      </table>
      <p className="hint">
        Un pouvoir est une option : on peut toujours y renoncer.
      </p>

      <h3>Crier « Tamalou »</h3>
      <p>
        Au début de son tour, avant de piocher, on peut annoncer. Chacun des
        autres joue alors <strong>un dernier tour</strong>, puis tout le monde
        retourne ses cartes.
      </p>
      <ul>
        <li>
          Si celui qui a annoncé est <strong>seul au plus bas total</strong>, il
          marque <strong>0</strong> et les autres marquent le leur.
        </li>
        <li>
          Sinon il marque son total <strong>plus dix points de pénalité</strong>,
          et celui qui était vraiment au plus bas marque 0.
        </li>
      </ul>
      <p className="hint">
        À égalité au plus bas, l'annonce est ratée : annoncer, c'est prétendre
        être <em>seul</em> devant.
      </p>

      <h3>Si personne n'ose</h3>
      <p>
        Quand le talon est épuisé, la manche s'arrête d'elle-même. Chacun compte
        ce qu'il a, et le plus bas ne marque rien. Le talon
        <strong> ne se recycle pas</strong> — c'est ce qui garantit qu'une manche
        finit, même à une table de prudents.
      </p>

      <h3>Fin de partie</h3>
      <p>
        Dès qu'un joueur franchit le plafond, la partie s'arrête — et c'est le
        <strong> plus petit total</strong> qui l'emporte, pas celui qui a
        déclenché la fin.
      </p>

      <h3>Une note sur la mémoire</h3>
      <p className="hint">
        Ce que tu regardes t'est montré quelques secondes, puis disparaît. Rien
        n'est gardé : recharger la page efface ce que tu avais vu. C'est
        volontaire — se souvenir <em>est</em> le jeu, et un aide-mémoire jouerait
        à ta place.
      </p>
    </div>
  );
}
