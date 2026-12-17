import React from 'react';
import ScrollReveal from '../ui/ScrollReveal';
import PlanCards from '../pricing/PlanCards';
import PlanNotes, { SessionDefinition } from '../pricing/PlanNotes';

// Plans, prices and limits are rendered from lib/plans.ts (single source of truth).
export default function PricingSection() {
  return (
    <section id="pricing" className="bg-white dark:bg-deep-teal py-20">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8">
        <ScrollReveal>
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-4xl font-bold font-poppins text-deep-teal dark:text-white mb-4">
              Simple, Transparent Pricing
            </h2>
            <p className="text-lg text-text-dark/70 dark:text-light-mint/70 max-w-2xl mx-auto mb-6">
              Choose the plan that fits your needs. Upgrade or downgrade anytime.
            </p>
            <SessionDefinition />
          </div>
        </ScrollReveal>

        <PlanCards headingLevel="h3" />
        <PlanNotes />
      </div>
    </section>
  );
}
