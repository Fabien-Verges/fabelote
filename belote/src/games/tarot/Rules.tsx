// ── Les règles du tarot, telles que ce serveur les applique ──────────────────
// Le jeu le plus dense du salon, et celui dont les règles se racontent le moins
// bien en trois lignes. L'ordre suit celui d'une donne : ce qu'on annonce, ce
// qu'on fait du chien, ce qu'on a le droit de jouer, et comment on compte.
//
// Le barème des bouts vient en premier dans la section du décompte, parce que
// c'est LA chose qui surprend : le contrat n'est pas un nombre fixe.

export default function Rules() {
  return (
    <div className="rules">
      <p className="hint">
        Un jeu de <strong>78 cartes</strong> : quatre couleurs de quatorze cartes
        — l’as au dix, puis <em>valet, cavalier, dame, roi</em> —, vingt-et-un
        <strong> atouts</strong> numérotés, et l’<strong>excuse</strong>.
        À trois, quatre ou cinq joueurs. Un seul prend, les autres défendent.
      </p>

      <h3>La donne</h3>
      <table className="rules-table">
        <tbody>
          <tr><th>À trois</th><td>24 cartes chacun, 6 au chien</td></tr>
          <tr><th>À quatre</th><td>18 cartes chacun, 6 au chien</td></tr>
          <tr><th>À cinq</th><td>15 cartes chacun, 3 au chien</td></tr>
        </tbody>
      </table>
      <p className="hint">
        Le <strong>chien</strong> est le petit tas posé au milieu. À qui il revient
        dépend du contrat.
      </p>

      <h3>Les enchères</h3>
      <p>
        Chacun parle <strong>une seule fois</strong>, en commençant à gauche du
        donneur, et doit dépasser l’annonce précédente ou passer. Si tout le monde
        passe, on redonne.
      </p>
      <table className="rules-table">
        <tbody>
          <tr><th>Petite</th><td>on prend le chien et l’on écarte · ×1</td></tr>
          <tr><th>Garde</th><td>la même chose, mais cela compte double · ×2</td></tr>
          <tr><th>Garde sans</th><td>le chien vous revient sans que vous le voyiez · ×4</td></tr>
          <tr><th>Garde contre</th><td>le chien va à la défense · ×6</td></tr>
        </tbody>
      </table>

      <h3>L’écart</h3>
      <p>
        Sur une <em>petite</em> ou une <em>garde</em>, le chien est retourné devant
        tout le monde, puis le preneur le ramasse et remet autant de cartes de côté.
        Ces cartes comptent pour lui à la fin.
      </p>
      <p>
        On ne peut écarter <strong>ni roi, ni bout, ni excuse</strong>. Un atout ne
        s’écarte que si l’on ne peut pas faire autrement, et il est alors montré à
        toute la table.
      </p>

      <h3>À cinq : l’appel au roi</h3>
      <p>
        Le preneur <strong>appelle une carte</strong> — un roi, ou plus bas s’il a
        les quatre. Celui qui la détient devient son partenaire, mais
        <strong> ne dit rien</strong> : la table ne l’apprend qu’au moment où la
        carte tombe.
      </p>
      <p className="hint">
        Le roi appelé peut être au chien, ou le preneur peut s’appeler lui-même.
        Il joue alors seul contre quatre — et gagne quatre parts au lieu de deux.
      </p>

      <h3>Le jeu</h3>
      <p>C’est la règle la plus stricte de tous les jeux du salon, dans cet ordre :</p>
      <ul>
        <li>on <strong>fournit</strong> la couleur demandée ;</li>
        <li>si l’on ne l’a pas, on <strong>coupe</strong> — c’est une obligation,
            pas un choix ;</li>
        <li>en coupant, on doit <strong>monter</strong> sur le plus fort atout déjà
            posé, si on le peut ;</li>
        <li>si l’on n’a ni la couleur ni d’atout, tout est permis.</li>
      </ul>
      <p>
        L’<strong>excuse</strong> échappe à tout : elle se joue quand on veut, ne
        prend jamais le pli, et <strong>rentre chez celui qui l’a jouée</strong>,
        qui doit une carte basse au vainqueur du pli. Jouée au dernier pli, elle
        est perdue.
      </p>

      <h3>Le décompte</h3>
      <p>
        Le preneur doit atteindre un total qui <strong>dépend des bouts</strong> qu’il
        ramasse. Les bouts sont le <em>1 d’atout</em> (le petit), le <em>21</em> et
        l’<em>excuse</em>.
      </p>
      <table className="rules-table">
        <tbody>
          <tr><th>0 bout</th><td>il lui faut 56 points</td></tr>
          <tr><th>1 bout</th><td>51</td></tr>
          <tr><th>2 bouts</th><td>41</td></tr>
          <tr><th>3 bouts</th><td>36</td></tr>
        </tbody>
      </table>
      <p className="hint">
        C’est le cœur du jeu : 42 points passent largement avec deux bouts et
        chutent avec un seul.
      </p>

      <h4>Ce que vaut une carte</h4>
      <table className="rules-table">
        <tbody>
          <tr><th>Roi · petit · 21 · excuse</th><td>4,5 points</td></tr>
          <tr><th>Dame</th><td>3,5</td></tr>
          <tr><th>Cavalier</th><td>2,5</td></tr>
          <tr><th>Valet</th><td>1,5</td></tr>
          <tr><th>Tout le reste</th><td>0,5</td></tr>
        </tbody>
      </table>
      <p className="hint">Le paquet entier fait 91 points.</p>

      <h4>Ce que la donne rapporte</h4>
      <p>
        <strong>25 + l’écart au contrat</strong>, multiplié par le contrat. Le preneur
        encaisse autant de parts qu’il a d’adversaires ; à cinq avec un partenaire,
        deux parts pour lui et une pour l’appelé.
      </p>
      <p>
        Mener le <strong>petit au dernier pli</strong> vaut dix points de plus, pour
        le camp qui ramasse ce pli — même s’il perd la donne.
      </p>

      <h3>La partie</h3>
      <p>
        On joue un nombre de <strong>tours de table</strong> choisi dans le salon :
        un tour, c’est une donne pour chacun. Le meilleur total l’emporte.
      </p>
      <p className="hint">
        La poignée et le chelem ne sont pas encore là. Ce sont deux annonces
        facultatives qui changent le montant d’une donne, jamais son vainqueur.
      </p>
    </div>
  );
}
