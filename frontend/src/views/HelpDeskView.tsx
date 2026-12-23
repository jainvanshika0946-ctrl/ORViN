import { StatusLabel } from '../components/StatusLabel';
import type { SupportContact } from '../types/energy';

interface HelpDeskViewProps {
  support: SupportContact | null;
  campusName: string | null;
}

const GLOSSARY_ITEMS = [
  {
    term: 'Hourly readings (kW and kWh)',
    explanation:
      'Meter readings follow hourly intervals (HH:00). kW is the power demand during that hour, and over one full hour 1 kW of steady demand equals 1 kWh of energy used.',
  },
  {
    term: 'kVA estimated vs. kW and assumed power factor',
    explanation:
      'Transformers are rated in kVA (apparent power), while hourly building meters record kW (active power) and do not measure power factor. ORViN estimates transformer load as kVA = kW ÷ assumed power factor, clearly labelled as simulated and adjustable in Settings.',
  },
  {
    term: 'Sanctioned load',
    explanation:
      'The maximum power level agreed for a building based on its electrical breaker and campus allocation. Running near 100% leaves little room for extra equipment.',
  },
  {
    term: 'Expected range and avoidable cost (₹)',
    explanation:
      'The shaded blue-grey band shows typical hourly demand for each hour of the day. Hourly energy used above the upper expected band is summed in kWh and multiplied by your configured electricity tariff (₹/kWh) to estimate avoidable cost.',
  },
  {
    term: 'Transformer headroom (kVA)',
    explanation:
      'The spare capacity left between a transformer’s estimated peak load (kVA) and its rated kVA limit. Status bands (Normal under 70%, Watch 70–84%, Needs look 85%+) are based strictly on estimated kVA divided by rated kVA.',
  },
  {
    term: 'Simulate overnight fault',
    explanation:
      'A safe what-if slider on the Buildings screen that previews how an accidental overnight load (22:00 to 06:00) would add extra kWh and ₹ cost per night and per month. It never modifies live meter data.',
  },
];

export function HelpDeskView({ support, campusName }: HelpDeskViewProps) {
  return (
    <div className="lg:h-full lg:overflow-hidden flex flex-col gap-3 p-4 lg:p-5">
      <header className="shrink-0">
        <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight leading-snug text-[var(--text-primary)]">
          Help desk
        </h1>
        <p className="text-[15px] text-[var(--text-secondary)] mt-0.5 leading-snug">
          Plain-language guide to the numbers on ORViN and how hourly metrics are calculated.
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:flex-1 lg:min-h-0">
        {/* Left: Plain-language glossary */}
        <section
          aria-label="Metrics glossary"
          className="lg:col-span-7 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] flex flex-col lg:min-h-0 max-h-[460px] lg:max-h-none"
        >
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] shrink-0">
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Plain-language glossary
            </h2>
          </div>
          <dl className="flex-1 min-h-0 overflow-y-auto desk-scroll divide-y divide-[var(--border-hairline)] px-4">
            {GLOSSARY_ITEMS.map((item) => (
              <div key={item.term} className="py-3">
                <dt className="text-[14px] font-semibold text-[var(--text-primary)]">
                  {item.term}
                </dt>
                <dd className="text-[14px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                  {item.explanation}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Right: Status meanings + API-populated facility support contact */}
        <div className="lg:col-span-5 flex flex-col gap-3 lg:min-h-0 overflow-y-auto desk-scroll">
          <section
            aria-label="What each status label means"
            className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 space-y-3"
          >
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              What each status label means
            </h2>
            <div className="space-y-3 text-[14px]">
              <div>
                <StatusLabel status="normal" />
                <p className="text-[var(--text-secondary)] mt-0.5 leading-snug">
                  Under 70% of sanctioned kW (buildings) or rated kVA (transformers), inside the expected hourly range.
                </p>
              </div>
              <div className="border-t border-[var(--border-hairline)] pt-2.5">
                <StatusLabel status="watch" />
                <p className="text-[var(--text-secondary)] mt-0.5 leading-snug">
                  Between 70% and 84% of capacity, or briefly above the expected hourly band. Worth checking during routine rounds.
                </p>
              </div>
              <div className="border-t border-[var(--border-hairline)] pt-2.5">
                <StatusLabel status="needs_look" />
                <p className="text-[var(--text-secondary)] mt-0.5 leading-snug">
                  85% or higher of sanctioned kW or rated kVA, or sustained excess load above the expected band.
                </p>
              </div>
            </div>
          </section>

          <section
            aria-label="Facility support contact"
            className="bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[4px] p-4 space-y-2.5"
          >
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Facility support contact
            </h2>
            {support ? (
              <dl className="space-y-2 text-[14px]">
                {campusName && (
                  <div>
                    <dt className="text-[12px] text-[var(--text-muted)]">
                      Campus
                    </dt>
                    <dd className="font-medium text-[var(--text-primary)]">
                      {campusName}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-[12px] text-[var(--text-muted)]">Team</dt>
                  <dd className="font-medium text-[var(--text-primary)]">
                    {support.team}
                  </dd>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <dt className="text-[12px] text-[var(--text-muted)]">
                      Phone
                    </dt>
                    <dd className="tabular-nums text-[var(--text-primary)]">
                      {support.phone}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[var(--text-muted)]">
                      Email
                    </dt>
                    <dd className="text-[var(--accent)] break-all">
                      {support.email}
                    </dd>
                  </div>
                </div>
                <div>
                  <dt className="text-[12px] text-[var(--text-muted)]">
                    Office
                  </dt>
                  <dd className="text-[var(--text-secondary)]">
                    {support.office}
                  </dd>
                </div>
                <div>
                  <dt className="text-[12px] text-[var(--text-muted)]">
                    Hours
                  </dt>
                  <dd className="text-[var(--text-secondary)]">
                    {support.hours}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-[14px] text-[var(--text-muted)]">
                No facility support contact has been returned by the server yet.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
