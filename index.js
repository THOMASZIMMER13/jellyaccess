import { registerRootComponent } from 'expo';

import App from './App';

// registerRootComponent DOIT être appelé de façon synchrone au chargement du
// module : le différer (await) provoque « Application main has not been
// registered » et l'app ne s'ouvre pas. L'app suit le thème système d'iOS.
registerRootComponent(App);
