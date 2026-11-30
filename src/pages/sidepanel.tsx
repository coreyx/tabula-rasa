import { SidePanel } from '../ui/dashboard/SidePanel';
import { boot } from './boot';

void boot((store) => <SidePanel store={store} />);
