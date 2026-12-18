import { createApp, h, ref } from 'vue';
import { Button, Drawer, SearchInput } from '@remakelive/ui';
import '@remakelive/ui/styles.css';

createApp({
  setup() {
    const query = ref('');
    const open = ref(false);
    return () => h('div', {
      class: 'rm-theme',
      'data-theme': 'light',
      style: { '--control-height-sm': '22px', '--control-height-md': '26px', '--control-height-lg': '34px' },
    }, [
      h('div', { id: 'search-wrapper' }, [
        h(SearchInput, {
          modelValue: query.value,
          'onUpdate:modelValue': value => { query.value = value; },
          label: 'Search projects',
          clearLabel: 'Clear search',
          placeholder: 'Search projects',
        }),
      ]),
      h('output', { id: 'query' }, query.value),
      h(Button, { id: 'open-drawer', onClick: () => { open.value = true; } }, () => 'Open drawer'),
      h(Drawer, {
        modelValue: open.value,
        'onUpdate:modelValue': value => { open.value = value; },
        title: 'Project details',
      }, { default: () => h(Button, { id: 'drawer-target' }, () => 'Drawer action') }),
    ]);
  },
}).mount('#app');
