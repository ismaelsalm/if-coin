import { createRouter, createWebHistory } from 'vue-router';
import DashboardView from '@/views/DashboardView.vue';
import AccountsView from '@/views/AccountsView.vue';
import EnvelopesView from '@/views/EnvelopesView.vue';
import SettingsView from '@/views/SettingsView.vue';
import LedgerView from '@/views/LedgerView.vue';
import PlaceholderView from '@/views/PlaceholderView.vue';
import ProjectionView from '@/views/ProjectionView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: DashboardView },
    { path: '/accounts', component: AccountsView },
    { path: '/envelopes', component: EnvelopesView },
    { path: '/settings', component: SettingsView },
    { path: '/ledger', component: LedgerView },
    { path: '/projection', component: ProjectionView },
    {
      path: '/inventory',
      component: PlaceholderView,
      props: {
        title: 'Inventário de Bens e Garantias',
        milestone: 'Marco 4',
        description:
          'Catálogo de patrimônio vinculado às parcelas do cartão, status Quitados vs Em Pagamento e links/caminhos para notas fiscais.',
      },
    },
  ],
});
