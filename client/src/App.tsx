import { Routes, Route } from 'react-router-dom'
import Home from '@/pages/Home'
import { Agentation } from 'agentation'

function App() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Home />} />
      </Routes>
      {import.meta.env.DEV && <Agentation endpoint="http://localhost:4747" />}
    </>
  )
}

export default App
