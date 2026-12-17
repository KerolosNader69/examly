import React from 'react';
import Link from 'next/link';
import Card from '../ui/Card';
import ScrollReveal from '../ui/ScrollReveal';
import {
  PLAN_IDS,
  getPlan,
  formatPlanPrice,
  planPricePeriod,
  planFeatureList,
  type PlanId,
} from '@/lib/plans';

const CTA: Record<PlanId, { label: string; href: string }> = {
  free: { label: 'Get Started Free', href: '/signup' },
  basic: { label: 'Contact us to upgrade', href: '/contact?subject=sales' },
  pro: { label: 'Contact us to upgrade', href: '/contact?subject=sales' },
  enterprise: { label: 'Contact Sales', href: '/contact?subject=sales' },
};

/** Only highlight the plan that carries the one enforced extra feature. */
const HIGHLIGHT: PlanId = 'pro';

export default function PlanCards({ headingLevel = 'h2' }: { headingLevel?: 'h2' | 'h3' }) {
  const Heading = headingLevel;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 max-w-7xl mx-auto">
      {PLAN_IDS.map((id) => {
        const plan = getPlan(id);
        const highlighted = id === HIGHLIGHT;
        const cta = CTA[id];
        return (
          <ScrollReveal key={id}>
            <Card
              hover={false}
              className={`relative h-full ${
                highlighted ? 'ring-2 ring-primary-teal transform lg:-translate-y-2 shadow-xl' : ''
              }`}
            >
              {highlighted && (
                <div className="absolute -top-4 left-1/2 -translate-x-1/2">
                  <span className="bg-primary-teal text-white px-4 py-1 rounded-full text-sm font-semibold whitespace-nowrap">
                    Includes Telegram bot
                  </span>
                </div>
              )}

              <div className="space-y-6">
                <div>
                  <Heading className="text-2xl font-bold font-poppins text-deep-teal dark:text-white mb-2">
                    {plan.name.en}
                  </Heading>
                  <p className="text-text-dark/70 dark:text-light-mint/70">{plan.tagline.en}</p>
                </div>

                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-3xl font-bold font-poppins text-primary-teal">{formatPlanPrice(id)}</span>
                  <span className="text-xs text-text-dark/50 dark:text-light-mint/50 font-medium">
                    ({planPricePeriod(id)})
                  </span>
                </div>

                <ul className="space-y-3">
                  {planFeatureList(id).map((feature) => (
                    <li key={feature} className="flex items-start">
                      <svg
                        className="w-5 h-5 text-primary-teal mr-3 mt-0.5 flex-shrink-0"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                      <span className="text-text-dark/80 dark:text-light-mint/80">{feature}</span>
                    </li>
                  ))}
                </ul>

                <Link
                  href={cta.href}
                  className={`block w-full text-center px-6 py-3 rounded-card font-medium transition-all duration-200 hover:scale-105 hover:shadow-lg active:scale-100 ${
                    highlighted
                      ? 'bg-primary-teal text-white hover:bg-light-mint'
                      : 'bg-transparent border-2 border-primary-teal text-primary-teal hover:bg-primary-teal hover:text-white'
                  }`}
                >
                  {cta.label}
                </Link>
              </div>
            </Card>
          </ScrollReveal>
        );
      })}
    </div>
  );
}
