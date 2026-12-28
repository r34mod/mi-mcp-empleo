import { AdapterError } from "../domain/errors.js";
import { adzunaAdapter } from "./adzuna.js";
import { arbeitnowAdapter } from "./arbeitnow.js";
import { genericFeedAdapter } from "./generic-feed.js";
import { greenhouseAdapter } from "./greenhouse.js";
import { joobleAdapter } from "./jooble.js";
import { leverAdapter } from "./lever.js";
import { personioAdapter } from "./personio.js";
import { smartRecruitersAdapter } from "./smartrecruiters.js";
import { successFactorsAdapter } from "./successfactors.js";
import { talentClueAdapter } from "./talentclue.js";
import type { AdapterName, JobSourceAdapter } from "./types.js";
import { viterbitAdapter } from "./viterbit.js";
import { workdayAdapter } from "./workday.js";

export class AdapterRegistry {
  private readonly adapters = new Map<AdapterName, JobSourceAdapter>();

  constructor(initialAdapters: JobSourceAdapter[] = []) {
    for (const adapter of initialAdapters) {
      this.register(adapter);
    }
  }

  register(adapter: JobSourceAdapter): this {
    this.adapters.set(adapter.name, adapter);
    return this;
  }

  get(name: AdapterName): JobSourceAdapter {
    const adapter = this.adapters.get(name);
    if (!adapter) {
      throw new AdapterError("invalid_source", `No existe ningún conector registrado para "${name}"`);
    }
    return adapter;
  }

  list(): AdapterName[] {
    return [...this.adapters.keys()];
  }
}

export function createDefaultAdapterRegistry(): AdapterRegistry {
  return new AdapterRegistry([
    workdayAdapter,
    successFactorsAdapter,
    viterbitAdapter,
    talentClueAdapter,
    greenhouseAdapter,
    leverAdapter,
    personioAdapter,
    smartRecruitersAdapter,
    adzunaAdapter,
    joobleAdapter,
    arbeitnowAdapter,
    genericFeedAdapter
  ]);
}
