import { Component, type ReactNode } from 'react';

/** Stands in for the page when drawing it failed. The clip itself is safe in its files. */
export class Mishap extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="mc-alone" role="alert">
        <p>The canvas could not be drawn. Your clip is safe.</p>
        <button
          type="button"
          className="dc-button dc-button-secondary dc-button-md"
          onClick={() => location.reload()}
        >
          Reload
        </button>
      </main>
    );
  }
}
