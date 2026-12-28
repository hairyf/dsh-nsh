import { View } from 'nsh';
import { colors, Icon } from '../../../components/gallery-ui';
import { RunningDots } from '../../ui/running-dots';

export function AgentStatus(p:{status:string}) {
  const done=()=>/^(completed|done|success|succeeded|finished)$/i.test(p.status);
  const failed=()=>/fail|error/i.test(p.status);
  const cancelled=()=>/cancel|abort|stopped/i.test(p.status);
  return <View testID={'agent-status-'+p.status} style={{width:16,height:16,alignItems:'center',justifyContent:'center'}}>
    <If when={p.status==='running'} else={
      <Icon name={done()?'check-circle':failed()||cancelled()?'close':'clock'} size={15} tint={done()?colors.up:failed()?colors.danger:colors.muted}/>
    }><RunningDots testID="agent-running"/></If>
  </View>;
}
