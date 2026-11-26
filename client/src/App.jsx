import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Auth from './pages/Auth.jsx';
import Rooms from './pages/Rooms.jsx';
import Whiteboard from './pages/Whiteboard.jsx';

function Protected({ children }) {
  const { token } = useAuth();
  const location = useLocation();
  return token ? children : <Navigate to="/signin" state={{ from: location.pathname }} replace />;
}

export default function App() {
  const { token } = useAuth();
  return (
    <Routes>
      <Route path="/signin" element={<Auth mode="signin" />} />
      <Route path="/signup" element={<Auth mode="signup" />} />
      <Route path="/rooms" element={<Protected><Rooms /></Protected>} />
      <Route path="/room/:code" element={<Protected><Whiteboard /></Protected>} />
      <Route path="*" element={<Navigate to={token ? '/rooms' : '/signin'} replace />} />
    </Routes>
  );
}
