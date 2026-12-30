import { difference, rewritten, type Suggestion } from './suggestions';

/** What a suggestion writes that no frame shows as a whole, such as a script or a chart's numbers. */
export function Rewritten({ suggestion }: { suggestion: Suggestion }) {
  return rewritten(suggestion).map(({ place, from, to }, n) => {
    const { before, gone, come, after } = difference(from, to);
    return (
      <div key={`${n} ${place}`} className="mc-suggestion-words">
        <p className="mc-hint">{place}</p>
        <p>
          {before}{' '}
          {gone && (
            <del>
              <span className="dc-sr-only">Delete </span>
              {gone}
            </del>
          )}{' '}
          {come && (
            <ins>
              <span className="dc-sr-only">Add </span>
              {come}
            </ins>
          )}{' '}
          {after}
        </p>
      </div>
    );
  });
}
