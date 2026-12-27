import React from 'react';
import { useWindowDimensions } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';

type Props = React.ComponentProps<typeof SafeAreaView>;

/** Keeps screens below the shared mobile staff header from applying the top inset twice. */
export default function StaffSafeAreaView({ edges, ...props }: Props) {
  const { user } = useAuth();
  const { width } = useWindowDimensions();
  const role = String(user?.role || '').trim().toLowerCase();
  const hasMobileStaffHeader = width < 900 && ['osca admin', 'med admin', 'health center', 'super admin'].includes(role);
  const staffEdges = (edges ?? ['top', 'right', 'bottom', 'left'])
    .filter((edge): edge is Edge => edge !== 'top');

  return <SafeAreaView {...props} edges={hasMobileStaffHeader ? staffEdges : edges} />;
}
