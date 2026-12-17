import React from 'react';
import Link from 'next/link';
import Card from '../ui/Card';
import ScrollReveal from '../ui/ScrollReveal';
import {
  TEACHER_PLAN_IDS,
  UPGRADE_HREF,
  getPlan,
  formatEgp,
  formatPlanPrice,
  planPricePeriod,
  planFeatureList,
} from '@/lib/plans';

/** One container width for everything in the pricing section (cards, institutions card, notes, FAQ). */
export const PRICING_CONTAINER = 'mx-auto w-full max-w-6xl';

/** Arabic text block: right-to-left, right-aligned, Arabic font. Size/weight come from the caller. */
export const ARABIC_TEXT = 'font-arabic text-right';

const CheckIcon = () => (
  <svg className="w-5 h-5 text-primary-teal mr-3 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
  </svg>
);

const outlineCta =
  'block w-full text-center px-6 py-3 rounded-card font-medium transition-all duration-200 hover:scale-105 hover:shadow-lg active:scale-100 bg-transparent border-2 border-primary-teal text-primary-teal hover:bg-primary-teal hover:text-white';

const CTA: Record<(typeof TEACHER_PLAN_IDS)[number], { label: string; href: string }> = {
  free: { label: 'Get Started Free', href: '/signup' },
  starter: { label: 'Contact us to upgrade', href: UPGRADE_HREF },
  pro: { label: 'Contact us to upgrade', href: UPGRADE_HREF },
  business: { label: 'Contact us to upgrade', href: UPGRADE_HREF },
};

/**
 * Schools & universities: the existing "Contact Sales" card, unchanged except its title
 * (it used to be called "Pro", which is now a teacher plan) and its first line, which named the
 * old Basic plan. Not a priced plan.
 */
const INSTITUTION_CARD = {
  name: 'Schools & Universities',
  description: 'For schools and institutions',
  price: 'Custom',
  period: 'for institutions',
  features: ['All teacher features', 'Multiple teacher accounts', 'Admin dashboard', 'API access', 'Dedicated support', 'Custom integration'],
  cta: 'Contact Sales',
  href: '/contact?subject=sales',
};

/** "1,000 EGP"; the Free card shows "0 EGP" so "Free" is not repeated under its title. */
function cardPrice(id: (typeof TEACHER_PLAN_IDS)[number]): string {
  const p = getPlan(id).priceMonthlyEgp;
  return p === 0 ? formatEgp(0) : formatPlanPrice(id);
}

/** Teacher plans (prices, quotas and gated features from lib/plans.ts) + the institutions card. */
export default function PlanCards({ headingLevel = 'h2' }: { headingLevel?: 'h2' | 'h3' }) {
  const Heading = headingLevel;
  return (
    <div className={`${PRICING_CONTAINER} space-y-6`}>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
        {TEACHER_PLAN_IDS.map((id) => {
          const plan = getPlan(id);
          const cta = CTA[id];
          return (
            <ScrollReveal key={id} className="h-full">
              <Card hover={false} className="h-full flex flex-col">
                <div className="flex flex-col gap-6 flex-1">
                  {/* English and Arabic names side by side, same size and weight. */}
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <Heading className="text-2xl font-bold font-poppins text-deep-teal dark:text-white">{plan.name.en}</Heading>
                    <span dir="rtl" lang="ar" className={`${ARABIC_TEXT} text-2xl leading-normal font-bold text-deep-teal dark:text-white`}>
                      {plan.name.ar}
                    </span>
                  </div>

                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-3xl font-bold font-poppins text-primary-teal">{cardPrice(id)}</span>
                    <span className="text-xs text-text-dark/50 dark:text-light-mint/50 font-medium">({planPricePeriod(id)})</span>
                  </div>

                  <ul className="space-y-3 flex-1">
                    {planFeatureList(id).map((feature) => (
                      <li key={feature} className="flex items-start">
                        <CheckIcon />
                        <span className="text-text-dark/80 dark:text-light-mint/80">{feature}</span>
                      </li>
                    ))}
                  </ul>

                  <Link href={cta.href} className={outlineCta}>
                    {cta.label}
                  </Link>
                </div>
              </Card>
            </ScrollReveal>
          );
        })}
      </div>

      <ScrollReveal>
        <Card hover={false}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-10">
            <div className="flex flex-col gap-6">
              <div>
                <Heading className="text-2xl font-bold font-poppins text-deep-teal dark:text-white mb-2">{INSTITUTION_CARD.name}</Heading>
                <p className="text-text-dark/70 dark:text-light-mint/70">{INSTITUTION_CARD.description}</p>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold font-poppins text-primary-teal">{INSTITUTION_CARD.price}</span>
                <span className="text-xs text-text-dark/50 dark:text-light-mint/50 font-medium">({INSTITUTION_CARD.period})</span>
              </div>
              <Link href={INSTITUTION_CARD.href} className={`${outlineCta} lg:mt-auto`}>
                {INSTITUTION_CARD.cta}
              </Link>
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3 content-start">
              {INSTITUTION_CARD.features.map((feature) => (
                <li key={feature} className="flex items-start">
                  <CheckIcon />
                  <span className="text-text-dark/80 dark:text-light-mint/80">{feature}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      </ScrollReveal>
    </div>
  );
}
