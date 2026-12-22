import './glass-loading-rows.css';

export function GlassLoadingRows({ label }: { label: string }) {
  return (
    <section className="ogm-loading-rows" role="status">
      <p>{label}</p>
      {[0, 1].map((index) => (
        <div className="ogm-loading-row" aria-hidden="true" key={index}>
          <span />
          <div>
            <span />
            <span />
          </div>
        </div>
      ))}
    </section>
  );
}
