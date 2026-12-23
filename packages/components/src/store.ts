import { createStore } from 'solid-js/store';
import { PhotonClient, stripAuthParams } from '@photonhealth/sdk';
import type {
  Catalog,
  DispenseUnit,
  MutationCreatePrescriptionArgs,
  Patient,
  Permission,
  Prescription,
  PrescriptionTemplate,
  Treatment
} from '@photonhealth/sdk/dist/types';
import gql from 'graphql-tag';
import jwtDecode from 'jwt-decode';
import type { GraphQLFormattedError } from 'graphql';

/**
 * Drops the Auth0 redirect params from the address bar without navigating,
 * keeping the host app's own query string — some consumers rely on it
 * surviving a login round trip.
 *
 * replaceState rather than pushState: a URL holding a spent authorization code
 * must not be reachable by pressing Back either, or the failure comes straight
 * back.
 */
const clearAuthParamsFromUrl = (): void => {
  window.history.replaceState(
    null,
    window.document.title,
    `${window.location.pathname}${stripAuthParams(window.location.search)}`
  );
};

const defaultOnRedirectCallback = (appState?: any): void => {
  if (appState?.returnTo) {
    window.location.replace(appState?.returnTo);
  } else {
    clearAuthParamsFromUrl();
  }
};

const MAX_RENEWAL_DELAY_MS = 60_000;

/** Auth0 gave no answer, so the session may still be good. */
const isUnconfirmed = (err: unknown): err is Error =>
  err instanceof Error &&
  (err.name === 'SessionTimeoutError' || err.name === 'SessionUnreachableError');

const CATALOG_TREATMENTS_FIELDS = gql`
  fragment CatalogTreatmentsFieldsComponentFragment on Catalog {
    treatments {
      id
      name
    }
    templates {
      id
      daysSupply
      dispenseAsWritten
      dispenseQuantity
      dispenseUnit
      instructions
      notes
      fillsAllowed
      treatment {
        id
        name
      }
    }
  }
`;

const CatalogTreatmentFieldsMap = {
  CatalogTreatmentsFieldsComponentFragment: CATALOG_TREATMENTS_FIELDS
};

export class PhotonClientStore {
  public readonly sdk: PhotonClient;
  private setStore;
  private store;
  public authentication: {
    state: {
      user: any;
      isAuthenticated: boolean;
      isInOrg: boolean;
      permissions: Permission[];
      error?: string;
      isLoading: boolean;
    };
    /** Resolves to whether the authorization code exchange actually succeeded. */
    handleRedirect: (url?: string) => Promise<boolean>;
    checkSession: () => Promise<void>;
    recoverSession: () => Promise<void>;
    login: (args?: object) => Promise<void>;
    logout: () => Promise<void>;
  };
  public getSDK: () => PhotonClient;
  public clinical: {
    catalog: {
      state: {
        isLoading: boolean;
        treatments: Treatment[];
        templates: PrescriptionTemplate[];
      };
      getCatalog: (args: { id: string }) => void;
    };
    catalogs: {
      state: {
        isLoading: boolean;
        catalogs: Catalog[];
      };
      getCatalogs: () => void;
    };
    dispenseUnits: {
      state: {
        isLoading: boolean;
        dispenseUnits: Array<DispenseUnit & { id: string }>;
      };
      getDispenseUnits: () => void;
    };
    patients: {
      state: {
        isLoading: boolean;
        patients: Patient[];
        finished: boolean;
      };
      getPatients: (args?: {
        after?: string;
        first?: number;
        name?: string;
        clear?: boolean;
      }) => void;
    };
    patient: {
      state: {
        isLoading: boolean;
        patient?: Patient;
      };
      getPatient: (args: { id: string }) => Promise<Patient>;
    };
    prescription: {
      state: {
        isLoading: boolean;
        data?: Prescription;
        errors: readonly GraphQLFormattedError[];
        error?: any;
      };
      createPrescription: (args: MutationCreatePrescriptionArgs) => Promise<{
        data: { createPrescription: Prescription } | null | undefined;
        errors: readonly GraphQLFormattedError[] | undefined;
      }>;
    };
  };

  public autoLogin: boolean;
  /** The last check got no answer, so the session may still be good. */
  private sessionUnconfirmed = false;
  /** Set while Auth0 can't be reached at all: when to try again, and the wait after that. */
  private renewal?: { at: number; delay: number };

  public constructor(sdk: PhotonClient, autoLogin = false) {
    this.sdk = sdk;
    this.autoLogin = autoLogin;

    const [store, setStore] = createStore<{
      authentication: {
        isAuthenticated: boolean;
        isInOrg: boolean;
        isLoading: boolean;
        permissions: Permission[];
        error?: string;
        user: any;
      };
      catalog: {
        isLoading: boolean;
        treatments: Treatment[];
        templates: PrescriptionTemplate[];
      };
      catalogs: {
        isLoading: boolean;
        catalogs: Catalog[];
      };
      dispenseUnits: {
        isLoading: boolean;
        dispenseUnits: Array<DispenseUnit & { id: string }>;
      };
      patients: {
        isLoading: boolean;
        patients: Patient[];
        finished: boolean;
      };
      patient: {
        isLoading: boolean;
        patient?: Patient;
      };
      prescription: {
        isLoading: boolean;
        errors: GraphQLFormattedError[];
        error?: any;
        data?: Prescription;
      };
    }>({
      authentication: {
        isAuthenticated: false,
        isInOrg: false,
        permissions: [],
        isLoading: true,
        error: undefined,
        user: undefined
      },
      catalog: {
        isLoading: false,
        treatments: [],
        templates: []
      },
      catalogs: {
        isLoading: false,
        catalogs: []
      },
      dispenseUnits: {
        isLoading: false,
        dispenseUnits: new Array<DispenseUnit & { id: string }>()
      },
      patients: {
        isLoading: false,
        patients: [],
        finished: false
      },
      patient: {
        isLoading: false,
        patient: undefined
      },
      prescription: {
        isLoading: false,
        errors: [],
        error: undefined,
        data: undefined
      }
    });
    this.setStore = setStore;
    this.store = store;
    this.authentication = {
      state: store.authentication,
      handleRedirect: async (url?: string): Promise<boolean> => {
        try {
          const result = await this.sdk.authentication.handleRedirect(url);
          defaultOnRedirectCallback(result?.appState);
          await this.authentication.checkSession();
          return true;
        } catch (err: any) {
          const urlParams = new URLSearchParams(window.location.search);
          const errorMessage = urlParams.get('error_description');

          clearAuthParamsFromUrl();

          if (err?.message?.includes('must be an organization id')) {
            this.setStore('authentication', {
              ...this.store.authentication,
              error: 'The provided organization id is invalid or does not exist',
              isLoading: false
            });
          } else if (errorMessage?.includes('is not part of the org')) {
            this.setStore('authentication', {
              ...this.store.authentication,
              error: 'User is not authorized',
              isLoading: false
            });
          } else {
            await this.checkSession();

            if (!this.store.authentication.isAuthenticated) {
              this.setStore('authentication', {
                ...this.store.authentication,
                // The session check's own error says what to do about it.
                error:
                  this.store.authentication.error ?? err?.message ?? 'Unable to complete sign in',
                isLoading: false
              });
            }
          }
          return false;
        }
      },
      checkSession: this.checkSession.bind(this),
      recoverSession: this.recoverSession.bind(this),
      login: this.login.bind(this),
      logout: this.logout.bind(this)
    };
    this.getSDK = this._getSDK.bind(this);
    this.clinical = {
      catalog: {
        state: store.catalog,
        getCatalog: this.getCatalog.bind(this)
      },
      catalogs: {
        state: store.catalogs,
        getCatalogs: this.getCatalogs.bind(this)
      },
      dispenseUnits: {
        state: store.dispenseUnits,
        getDispenseUnits: this.getDispenseUnits.bind(this)
      },
      patients: {
        state: store.patients,
        getPatients: this.getPatients.bind(this)
      },
      patient: {
        state: store.patient,
        getPatient: this.getPatient.bind(this)
      },
      prescription: {
        state: store.prescription,
        createPrescription: this.createPrescription.bind(this)
      }
    };
  }

  private _getSDK() {
    return this.sdk;
  }

  /**
   * After a check that got no answer, picks up a token that arrived late or from another tab.
   * If Auth0 couldn't be reached, also renews, less and less often. Neither can redirect
   * behind the retry button.
   */
  private async recoverSession() {
    if (!this.sessionUnconfirmed) return;
    const auth = this.sdk.authentication;
    const { renewal } = this;
    let token: string | undefined;
    if (renewal && Date.now() >= renewal.at) {
      const delay = Math.min(renewal.delay * 2, MAX_RENEWAL_DELAY_MS);
      // Set before the request, so the next call doesn't start another one.
      this.renewal = { at: Date.now() + delay, delay };
      try {
        token = await auth.renewAccessTokenSilently();
      } catch (err) {
        if (isUnconfirmed(err) || !this.sessionUnconfirmed) return;
        // Auth0 answered, but not with a token. Only a new sign-in will help.
        this.sessionUnconfirmed = false;
        this.renewal = undefined;
        this.setStore('authentication', {
          // Without autoLogin there is no retry button, only the signed-out state.
          error: this.autoLogin
            ? 'Photon couldn’t confirm your session. Please sign in again.'
            : undefined
        });
        return;
      }
    } else {
      token = await auth.getCachedAccessToken();
    }
    if (token && this.sessionUnconfirmed) await this.checkSession();
  }

  private async checkSession() {
    const auth = this.sdk.authentication;
    try {
      // getAccessToken already renews the session. Both checkSession and
      // isAuthenticated would run the same silent exchange again on failure.
      // Manual login still needs Auth0's cookie-gated, non-redirecting check.
      if (!this.autoLogin) await auth.checkSession();
      const shouldGetToken = this.autoLogin || !!(await auth.getUser());
      const token = shouldGetToken ? await auth.getAccessToken() : undefined;
      // Renewal can change the cached identity. Read it after the exchange.
      const user = token ? await auth.getUser() : undefined;
      let permissions: Permission[] = [];
      if (token && user) {
        try {
          permissions = jwtDecode<{ permissions?: Permission[] }>(token).permissions ?? [];
        } catch {
          // A token without readable claims grants no permissions.
        }
      }

      this.setStore('authentication', {
        user,
        isAuthenticated: !!user,
        isLoading: false,
        isInOrg: !!this.sdk.organization && this.sdk.organization === user?.org_id,
        permissions,
        error: undefined
      });
      this.sessionUnconfirmed = false;
      this.renewal = undefined;
    } catch (err) {
      const unconfirmed = isUnconfirmed(err);
      // Slow or offline is not signed out. Keep the user's work on screen; the
      // next background check tries again.
      if (unconfirmed && this.store.authentication.isAuthenticated) return;
      this.sessionUnconfirmed = unconfirmed;
      const unreachable = unconfirmed && err.name === 'SessionUnreachableError';
      this.renewal = unreachable ? this.renewal ?? { at: 0, delay: 5_000 } : undefined;
      const needsLogin = err instanceof Error && (err.name === 'LoginLoopError' || unconfirmed);
      this.setStore('authentication', {
        user: undefined,
        isAuthenticated: false,
        isInOrg: false,
        permissions: [],
        isLoading: false,
        error: needsLogin ? err.message : undefined
      });
    }
  }

  private async login(args = {}) {
    // Starts a redirect. Checking the session here ran while the page was still
    // unloading, and its silent-auth failure started a second redirect that
    // overwrote this one's transaction, so the callback failed "Invalid state".
    await this.sdk.authentication.login(args);
  }

  private async logout(args = {}) {
    await this.sdk.authentication.logout(args);
    this.setStore('authentication', {
      ...this.store.authentication,
      isAuthenticated: false,
      isInOrg: false,
      permissions: [],
      user: undefined
    });
  }

  private async getPatients(args?: {
    after?: string;
    first?: number;
    name?: string;
    clear?: boolean;
  }) {
    if (!args) {
      args = {};
    }
    this.setStore('patients', {
      ...this.store.patients,
      isLoading: true
    });
    const { data } = await this.sdk.clinical.patient.getPatients(args);
    this.setStore('patients', {
      ...this.store.patients,
      isLoading: false,
      patients: args.clear ? data.patients : this.store.patients.patients.concat(data.patients),
      finished: data.patients.length == 0
    });
  }

  private async getPatient(args: { id: string }) {
    this.setStore('patient', {
      ...this.store.patient,
      isLoading: true
    });
    const { data } = await this.sdk.clinical.patient.getPatient(args);
    this.setStore('patient', {
      ...this.store.patient,
      isLoading: false,
      patient: data.patient
    });
    return data.patient;
  }

  private async getCatalog(args: { id: string }) {
    this.setStore('catalog', {
      ...this.store.catalog,
      isLoading: true
    });
    const { data } = await this.sdk.clinical.catalog.getCatalog({
      id: args.id,
      fragment: CatalogTreatmentFieldsMap
    });
    this.setStore('catalog', {
      ...this.store.catalog,
      isLoading: false,
      treatments: data.catalog.treatments.map((x) => x!) || [],
      templates: data.catalog.templates.map((x) => x!) || []
    });
  }

  private async getCatalogs() {
    this.setStore('catalogs', {
      ...this.store.catalogs,
      isLoading: true
    });
    const { data } = await this.sdk.clinical.catalog.getCatalogs();
    this.setStore('catalogs', {
      ...this.store.catalogs,
      isLoading: false,
      catalogs: data.catalogs
    });
  }

  private async getDispenseUnits() {
    this.setStore('dispenseUnits', {
      ...this.store.dispenseUnits,
      isLoading: true
    });
    const { data } = await this.sdk.clinical.prescription.getDispenseUnits();
    this.setStore('dispenseUnits', {
      ...this.store.dispenseUnits,
      isLoading: false,
      dispenseUnits: data.dispenseUnits.map((x, idx) => ({
        id: String(idx),
        ...x
      }))
    });
  }

  private async createPrescription(args: MutationCreatePrescriptionArgs) {
    this.setStore('prescription', {
      ...this.store.prescription,
      isLoading: true
    });
    const createPrescriptionMutation = this.sdk.clinical.prescription.createPrescription({});
    try {
      const { data, errors } = await createPrescriptionMutation({
        variables: args,
        refetchQueries: [],
        awaitRefetchQueries: false
      });
      if (errors && errors.length > 0) {
        this.setStore('prescription', {
          ...this.store.prescription,
          errors: [...errors]
        });
      }
      if (data?.createPrescription) {
        this.setStore('prescription', {
          ...this.store.prescription,
          data: data.createPrescription
        });
      }
      this.setStore('prescription', {
        ...this.store.prescription,
        isLoading: false
      });
      return {
        data,
        errors
      };
    } catch (e) {
      this.setStore('prescription', {
        ...this.store.prescription,
        error: e,
        isLoading: false
      });
      return {
        data: null,
        errors: []
      };
    }
  }
}
