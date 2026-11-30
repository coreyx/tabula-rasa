import { Dashboard } from '../ui/dashboard/Dashboard';
import { boot } from './boot';

void boot((store) => <Dashboard store={store} />);
